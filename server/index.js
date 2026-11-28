import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDb } from './db.js'
import { registerUser, verifyUser, issueToken, userFromAuth, revoke, createEmailToken, createVerificationChallenge, verificationResendAllowed, allowVerificationRetry, consumeVerificationCode, consumeVerificationLink, consumeEmailToken, markVerified, setPassword, setEmail, findByEmail, getUser, validPassword } from './auth.js'
import { requireOtpVerifierSecret, resolveSessionTtlSeconds } from './securityConfig.js'
import { createEmailProvider, assertEmailConfig, EmailDeliveryError } from './emailService.js'
import * as tpl from './emailTemplates.js'
import { search } from './coach/retriever.js'
import { getProvider } from './coach/provider.js'
import { validateLoadedState } from '@/services/progression/engine'
import { EVIDENCE_TYPES } from '@/data/requirements/schemaV1'
import { createSemanticInput, isTrustedSemanticInput, normalizeSemanticOutput } from '@/services/evaluation/semanticContract'
import { createGeminiSemanticProvider, GeminiSemanticProviderError } from './geminiSemanticProvider.js'
import {
  abandonCommitment,
  acceptCommitment,
  createRecoveryCommitment,
  extendCommitment,
  getCommitmentOverview,
  recordCompletion,
} from './commitments.js'
import { performance } from 'node:perf_hooks'

const MAX_BODY = 2 * 1024 * 1024
const SEMANTIC_MAX_BODY = 16 * 1024
const COMMITMENT_MAX_BODY = 8 * 1024
const SEMANTIC_MAX_FIELD_CHARS = 2000
const SEMANTIC_RATE_WINDOW_MS = 60_000
const SEMANTIC_USER_LIMIT = 5
const SEMANTIC_IP_LIMIT = 15
const SEMANTIC_PROVIDER_DEADLINE_MS = 60_000
const COMMITMENT_RATE_WINDOW_MS = 60_000
const DEFAULT_COMMITMENT_RATE_LIMITS = Object.freeze({
  writePerUser: 20,
  writePerIp: 60,
  readPerUser: 120,
  readPerIp: 300,
})
// These in-memory limits are only suitable for the single-process development lab.
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' }
const API_INDEX = {
  service: 'MYTHIC LEVELS API',
  apiBase: '/api',
  endpoints: [
    { method: 'GET', path: '/api/health', access: 'public', description: 'Check API availability.' },
    { method: 'POST', path: '/api/auth/register', access: 'public', description: 'Create an account.' },
    { method: 'POST', path: '/api/auth/login', access: 'public', description: 'Sign in.' },
    { method: 'POST', path: '/api/auth/verify', access: 'public', description: 'Verify an email link.' },
    { method: 'POST', path: '/api/auth/forgot', access: 'public', description: 'Request a password reset.' },
    { method: 'POST', path: '/api/auth/reset', access: 'public', description: 'Reset a password.' },
    { method: 'POST', path: '/api/auth/logout', access: 'bearer', description: 'Sign out.' },
    { method: 'GET', path: '/api/me', access: 'bearer', description: 'Get the signed-in account.' },
    { method: 'POST', path: '/api/auth/verify-otp', access: 'bearer', description: 'Verify an email code.' },
    { method: 'POST', path: '/api/auth/resend', access: 'bearer', description: 'Resend an email verification link.' },
    { method: 'POST', path: '/api/auth/email', access: 'bearer', description: 'Set an account email.' },
    { method: 'GET', path: '/api/save', access: 'bearer', description: 'Get the account save.' },
    { method: 'PUT', path: '/api/save', access: 'bearer', description: 'Update the account save.' },
    { method: 'POST', path: '/api/coach', access: 'verified-bearer', description: 'Ask the Coach a question.' },
    { method: 'GET', path: '/api/commitments', access: 'verified-bearer', description: 'Get the current commitment and history.' },
    { method: 'POST', path: '/api/commitments', access: 'verified-bearer', description: 'Accept a commitment.' },
    { method: 'POST', path: '/api/commitments/:id/extend', access: 'verified-bearer', description: 'Extend an active commitment.' },
    { method: 'POST', path: '/api/commitments/:id/complete', access: 'verified-bearer', description: 'Report commitment completion.' },
    { method: 'POST', path: '/api/commitments/:id/abandon', access: 'verified-bearer', description: 'Abandon an active commitment.' },
    { method: 'POST', path: '/api/commitments/:id/recover', access: 'verified-bearer', description: 'Accept a recovery commitment.' },
    { method: 'GET', path: '/api/semantic/status', access: 'public', description: 'Check semantic provider configuration status.' },
    { method: 'POST', path: '/api/semantic-advisory', access: 'public', description: 'Get non-binding advisory semantic feedback.' },
    { method: 'POST', path: '/api/semantic-analysis', access: 'verified-bearer', description: 'Developer-only semantic evaluation lab.' },
  ],
}

const toEnvelopeCode = (code) => String(code || 'UNKNOWN').toUpperCase().replace(/[^A-Z0-9]+/g, '_')
const neutralErrorMessage = (code) => ({
  unauthorized: 'Please sign in to continue.',
  forbidden: 'You do not have access to this action.',
  'rate-limited': 'Too many requests. Please wait a moment and try again.',
  'too-many-attempts': 'Too many attempts. Please wait a moment and try again.',
  'invalid-request': 'Please check your input and try again.',
  'server-error': 'Something went wrong on the server.',
}[code] || 'The request could not be completed.')

const send = (res, status, body) => {
  const requestId = res._requestId || crypto.randomUUID()
  const headers = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-request-id': requestId,
  }
  if (status === 429) headers['retry-after'] = '60'
  if (status >= 400 && body && typeof body === 'object' && typeof body.error === 'string') {
    headers['x-error-code'] = toEnvelopeCode(body.error)
    headers['x-error-message'] = neutralErrorMessage(body.error)
  }
  res.writeHead(status, headers)
  res.end(JSON.stringify(body))
}
const requestError = (status, code) => Object.assign(new Error(code), { status, code, requestError: true })
function readJson(req, maxBytes = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0
    let settled = false
    const chunks = []
    const cleanup = () => {
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('error', onError)
      req.removeListener('aborted', onAborted)
      req.removeListener('close', onClose)
    }
    const failAndDrain = (error) => {
      if (settled) return
      settled = true
      chunks.length = 0
      req.removeListener('data', onData)
      req.resume()
      reject(error)
    }
    const onData = (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        failAndDrain(requestError(413, 'too-large'))
        return
      }
      chunks.push(chunk)
    }
    const onEnd = () => {
      if (settled) { cleanup(); return }
      settled = true
      cleanup()
      let value
      try { value = JSON.parse(Buffer.concat(chunks).toString() || '{}') } catch {
        reject(requestError(400, 'bad-json'))
        return
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        reject(requestError(400, 'invalid-request-body'))
        return
      }
      resolve(value)
    }
    const onError = (error) => {
      if (settled) { cleanup(); return }
      settled = true
      cleanup()
      reject(error)
    }
    const onAborted = () => failAndDrain(requestError(400, 'request-aborted'))
    const onClose = () => {
      if (settled) cleanup()
      else failAndDrain(requestError(400, 'request-aborted'))
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
    req.on('close', onClose)
    const contentLength = Number(req.headers['content-length'])
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      failAndDrain(requestError(413, 'too-large'))
    } else {
      req.resume()
    }
  })
}

const isRecord = (value) => value !== null
  && typeof value === 'object'
  && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)

function validIdempotencyKey(value) {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= 128
    && !value.startsWith('system:')
    && /^[A-Za-z0-9._:-]+$/.test(value)
}

function exactKeys(value, expected) {
  return isRecord(value)
    && Object.keys(value).length === expected.length
    && expected.every((key) => Object.hasOwn(value, key))
}

function validCommitmentId(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function publicCommitment(commitment) {
  if (!commitment) return null
  const safe = { ...commitment }
  delete safe.userId
  return safe
}

function normalizeCommitmentRateLimits(value) {
  if (value !== undefined && !isRecord(value)) {
    throw new TypeError('commitmentRateLimits must be an object')
  }
  if (value && Object.keys(value).some((key) => !Object.hasOwn(DEFAULT_COMMITMENT_RATE_LIMITS, key))) {
    throw new TypeError('commitmentRateLimits contains an unknown limit')
  }
  const limits = { ...DEFAULT_COMMITMENT_RATE_LIMITS, ...(value || {}) }
  for (const [name, limit] of Object.entries(limits)) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100_000) {
      throw new TypeError(`commitment rate limit ${name} must be an integer from 1 to 100000`)
    }
  }
  return limits
}

const COMMITMENT_ERROR_STATUS = new Map([
  ['invalid-idempotency-key', 400],
  ['invalid-stage', 400],
  ['invalid-duration', 400],
  ['invalid-time-zone', 400],
  ['invalid-extension', 400],
  ['invalid-history-limit', 400],
  ['invalid-history-cursor', 400],
  ['commitment-not-found', 404],
  ['recovery-source-not-missed', 409],
  ['idempotency-conflict', 409],
  ['active-commitment-exists', 409],
  ['missing-player-save', 409],
  ['invalid-player-save', 409],
  ['locked-gate', 409],
  ['stage-already-complete', 409],
  ['gate-stages-complete', 409],
  ['stage-not-actionable', 409],
  ['commitment-not-active', 409],
  ['extension-window-closed', 409],
  ['deadline-passed', 409],
  ['extension-already-used', 409],
])

function parseDeveloperIds(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const ids = value.split(',').map((part) => part.trim())
  if (ids.some((id) => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) return null
  return new Set(ids.map(Number))
}

function safeModelName(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(value) ? value : null
}

function hasNarrativeContent(value) {
  return [...value.trim()].some((character) => {
    const codePoint = character.codePointAt(0)
    return codePoint > 0x20 && (codePoint < 0x7f || codePoint > 0x9f)
  })
}

export function createApp({
  db = openDb(),
  staticDir,
  mailer = null,
  emailProvider = null,
  appUrl = process.env.FRONTEND_URL || process.env.CLIENT_URL || process.env.APP_URL || 'http://localhost:5173',
  authLimit = 20,
  sessionTtlSeconds = resolveSessionTtlSeconds(),
  otpVerifierSecret = process.env.OTP_VERIFIER_SECRET,
  semanticLabEnv = process.env,
  semanticProvider: injectedSemanticProvider = null,
  semanticProviderDeadlineMs = SEMANTIC_PROVIDER_DEADLINE_MS,
  commitmentClock = () => new Date(),
  commitmentRateLimits = DEFAULT_COMMITMENT_RATE_LIMITS,
} = {}) {
  if (process.env.NODE_ENV === 'production') assertEmailConfig()
  sessionTtlSeconds = resolveSessionTtlSeconds(sessionTtlSeconds)
  otpVerifierSecret = requireOtpVerifierSecret(otpVerifierSecret)
  if (!Number.isSafeInteger(semanticProviderDeadlineMs)
    || semanticProviderDeadlineMs < 1
    || semanticProviderDeadlineMs > SEMANTIC_PROVIDER_DEADLINE_MS) {
    throw new Error(`semanticProviderDeadlineMs must be an integer from 1 to ${SEMANTIC_PROVIDER_DEADLINE_MS}`)
  }
  if (typeof commitmentClock !== 'function') throw new TypeError('commitmentClock must be a function')
  commitmentRateLimits = normalizeCommitmentRateLimits(commitmentRateLimits)
  const delivery = emailProvider || mailer || createEmailProvider()
  const attempts = new Map()
  const semanticUserAttempts = new Map()
  const semanticIpAttempts = new Map()
  const semanticInFlight = new Set()
  const commitmentAttempts = new Map()
  const semanticDeveloperIds = parseDeveloperIds(semanticLabEnv.SEMANTIC_LAB_DEVELOPER_USER_IDS)
  const semanticLabEnabled = semanticLabEnv.SEMANTIC_LAB_ENABLED === 'true' && semanticDeveloperIds !== null
  let semanticProvider = injectedSemanticProvider
  const limited = (ip) => {
    const t = Date.now()
    const a = attempts.get(ip)
    if (!a || a.reset < t) { attempts.set(ip, { n: 1, reset: t + 15 * 60_000 }); return false }
    return ++a.n > authLimit
  }
  const cleanSemanticAttempts = (now) => {
    for (const [key, entry] of semanticUserAttempts) {
      if (entry.resetAt <= now) semanticUserAttempts.delete(key)
    }
    for (const [key, entry] of semanticIpAttempts) {
      if (entry.resetAt <= now) semanticIpAttempts.delete(key)
    }
  }
  const semanticRateLimited = (userId, ip) => {
    const now = Date.now()
    cleanSemanticAttempts(now)
    const userKey = String(userId)
    const ipKey = ip || 'unknown'
    const userEntry = semanticUserAttempts.get(userKey)
    const ipEntry = semanticIpAttempts.get(ipKey)
    if ((userEntry && userEntry.count >= SEMANTIC_USER_LIMIT)
      || (ipEntry && ipEntry.count >= SEMANTIC_IP_LIMIT)) return true

    if (userEntry) userEntry.count += 1
    else semanticUserAttempts.set(userKey, { count: 1, resetAt: now + SEMANTIC_RATE_WINDOW_MS })
    if (ipEntry) ipEntry.count += 1
    else semanticIpAttempts.set(ipKey, { count: 1, resetAt: now + SEMANTIC_RATE_WINDOW_MS })
    return false
  }
  // Process-local limits are single-instance only; forwarded IP headers are deliberately ignored.
  const commitmentRateLimit = (isRead, userId, ip) => {
    const now = Date.now()
    for (const [key, entry] of commitmentAttempts) {
      if (entry.resetAt <= now) commitmentAttempts.delete(key)
    }
    const category = isRead ? 'read' : 'write'
    const checks = [
      [`${category}:user:${userId}`, commitmentRateLimits[`${category}PerUser`]],
      [`${category}:ip:${ip || 'unknown'}`, commitmentRateLimits[`${category}PerIp`]],
    ]
    const entries = checks.map(([key]) => commitmentAttempts.get(key))
    const blocked = entries
      .map((entry, index) => entry && entry.count >= checks[index][1] ? entry.resetAt : 0)
      .filter(Boolean)
    if (blocked.length) return Math.max(...blocked)
    for (let index = 0; index < checks.length; index += 1) {
      const [key] = checks[index]
      const entry = entries[index]
      if (entry) entry.count += 1
      else commitmentAttempts.set(key, { count: 1, resetAt: now + COMMITMENT_RATE_WINDOW_MS })
    }
    return 0
  }
  const getSemanticProvider = () => {
    if (!semanticProvider) semanticProvider = createGeminiSemanticProvider({ env: semanticLabEnv })
    return semanticProvider
  }
  const handleSemanticAnalysis = async (req, res) => {
    if (semanticLabEnv.NODE_ENV !== 'development') return send(res, 404, { error: 'not-found' })
    if (!semanticLabEnabled) return send(res, 503, { error: 'semantic-lab-unavailable' })
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      return send(res, 405, { error: 'method-not-allowed' })
    }

    const user = userFromAuth(db, req.headers.authorization)
    if (!user) return send(res, 401, { error: 'unauthorized' })
    if (!user.verifiedAt || !semanticDeveloperIds.has(user.userId)) {
      return send(res, 403, { error: 'forbidden' })
    }

    const contentType = req.headers['content-type'] || ''
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return send(res, 415, { error: 'unsupported-content-type' })
    }

    const userKey = String(user.userId)
    if (semanticInFlight.has(userKey)) return send(res, 409, { error: 'analysis-in-progress' })
    if (semanticRateLimited(user.userId, req.socket.remoteAddress)) {
      return send(res, 429, { error: 'rate-limited' })
    }

    semanticInFlight.add(userKey)
    let requestAccepted = false
    let providerInvocationStarted = false
    let providerResponseReceived = false
    let providerInfo = { provider: 'gemini', model: null }
    let latencyMs = null
    let controller
    let timeout
    let timedOut = false
    const abortForDisconnect = () => {
      if (!res.writableEnded) controller?.abort()
    }

    try {
      const body = await readJson(req, SEMANTIC_MAX_BODY)
      const allowedKeys = new Set(['gateId', 'stageId', 'fields'])
      if (Object.keys(body).some((key) => !allowedKeys.has(key))
        || typeof body.gateId !== 'string'
        || typeof body.stageId !== 'string'
        || !isRecord(body.fields)) {
        return send(res, 400, { error: 'invalid-request' })
      }

      const fieldEntries = Object.entries(body.fields)
      if (fieldEntries.length === 0 || fieldEntries.some(([field, value]) => (
        !EVIDENCE_TYPES.includes(field)
        || typeof value !== 'string'
        || !hasNarrativeContent(value)
        || [...value].length > SEMANTIC_MAX_FIELD_CHARS
      ))) {
        return send(res, 400, { error: 'invalid-request' })
      }

      const semantic = createSemanticInput({
        gateId: body.gateId,
        stageId: body.stageId,
        fields: body.fields,
      })
      if (!semantic.valid) return send(res, 400, { error: 'invalid-request' })
      const input = semantic.input
      if (!isTrustedSemanticInput(input)) return send(res, 500, { error: 'server-error' })
      requestAccepted = true

      controller = new AbortController()
      req.once('aborted', abortForDisconnect)
      res.once('close', abortForDisconnect)

      const startedAt = performance.now()
      let raw
      try {
        const provider = getSemanticProvider()
        providerInfo = {
          provider: provider?.name === 'gemini' ? 'gemini' : 'unknown',
          model: safeModelName(provider?.model),
        }
        const deadline = new Promise((_, reject) => {
          timeout = setTimeout(() => {
            timedOut = true
            controller.abort()
            reject(new Error('semantic-provider-timeout'))
          }, semanticProviderDeadlineMs)
        })
        const operation = Promise.resolve().then(() => provider.interpret(input, {
          signal: controller.signal,
          onRequestStart: () => { providerInvocationStarted = true },
          onResponseReceived: () => { providerResponseReceived = true },
        }))
        raw = await Promise.race([operation, deadline])
        providerResponseReceived = true
      } catch (error) {
        latencyMs = Math.max(0, Math.round(performance.now() - startedAt))
        if (req.aborted || res.destroyed) return
        const code = error instanceof GeminiSemanticProviderError ? error.code : error?.code
        if (timedOut || code === 'TIMEOUT') {
          return send(res, 504, {
            error: 'provider-timeout',
            requestAccepted,
            diagnostics: { ...providerInfo, providerInvocationStarted, providerResponseReceived, latencyMs },
          })
        }
        if (code === 'INVALID_RESPONSE') {
          return send(res, 502, {
            error: 'invalid-provider-output',
            requestAccepted,
            diagnostics: { ...providerInfo, providerInvocationStarted, providerResponseReceived, latencyMs },
          })
        }
        if (code === 'CANCELLED' && controller.signal.aborted) {
          return send(res, 504, {
            error: 'provider-timeout',
            requestAccepted,
            diagnostics: { ...providerInfo, providerInvocationStarted, providerResponseReceived, latencyMs },
          })
        }
        if (code === 'CONFIGURATION' || code === 'PROVIDER_FAILURE' || !code) {
          return send(res, 503, {
            error: 'provider-unavailable',
            requestAccepted,
            diagnostics: { ...providerInfo, providerInvocationStarted, providerResponseReceived, latencyMs },
          })
        }
        return send(res, 500, {
          error: 'server-error',
          requestAccepted,
          diagnostics: { ...providerInfo, providerInvocationStarted, providerResponseReceived, latencyMs },
        })
      } finally {
        clearTimeout(timeout)
        req.removeListener('aborted', abortForDisconnect)
        res.removeListener('close', abortForDisconnect)
      }

      latencyMs = Math.max(0, Math.round(performance.now() - startedAt))
      const validation = normalizeSemanticOutput(raw, input)
      const diagnostics = { ...providerInfo, providerInvocationStarted, providerResponseReceived, latencyMs }
      if (!validation.valid) {
        return send(res, 502, {
          error: 'invalid-provider-output',
          requestAccepted,
          diagnostics,
          validation: { valid: false },
        })
      }
      return send(res, 200, {
        requestAccepted,
        diagnostics,
        raw,
        validation: { valid: true },
        result: validation.value,
        advisory: true,
        progressionModified: false,
      })
    } catch (error) {
      if (req.aborted || res.destroyed) return
      if (error?.requestError) return send(res, error.status, { error: error.code })
      return send(res, 500, {
        error: 'server-error',
        ...(requestAccepted && {
          requestAccepted,
          diagnostics: { ...providerInfo, providerInvocationStarted, providerResponseReceived, latencyMs },
        }),
      })
    } finally {
      semanticInFlight.delete(userKey)
    }
  }
  const handleSemanticStatus = async (req, res) => {
    if (req.method !== 'GET') {
      res.setHeader('allow', 'GET')
      return send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.', requestId: res._requestId } })
    }
    if (req.headers.authorization) {
      const user = userFromAuth(db, req.headers.authorization)
      if (!user) {
        return send(res, 401, { error: { code: 'SEMANTIC_SESSION_EXPIRED', message: 'Please sign in again to use the semantic check.', requestId: res._requestId } })
      }
    }
    const configured = Boolean(typeof semanticLabEnv.GEMINI_API_KEY === 'string' && semanticLabEnv.GEMINI_API_KEY.trim())
    const model = safeModelName(
      typeof semanticLabEnv.GEMINI_MODEL === 'string' && semanticLabEnv.GEMINI_MODEL.trim()
        ? semanticLabEnv.GEMINI_MODEL.trim()
        : 'gemini-3.5-flash-lite'
    )
    return send(res, 200, {
      configured,
      consent: null,
      model,
      lastOutcome: null,
    })
  }
  const handleSemanticAdvisory = async (req, res) => {
    const reqId = res._requestId
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      return send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.', requestId: reqId } })
    }
    if (req.headers.authorization) {
      const user = userFromAuth(db, req.headers.authorization)
      if (!user) {
        return send(res, 401, { error: { code: 'SEMANTIC_SESSION_EXPIRED', message: 'Please sign in again to use the semantic check.', requestId: reqId } })
      }
    }
    const contentType = req.headers['content-type'] || ''
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return send(res, 415, { error: { code: 'UNSUPPORTED_CONTENT_TYPE', message: 'Unsupported content type.', requestId: reqId } })
    }
    const ipKey = req.socket.remoteAddress || 'unknown'
    if (semanticRateLimited(ipKey, ipKey)) {
      return send(res, 429, { error: { code: 'SEMANTIC_RATE_LIMITED', message: "You've used today's semantic checks.", requestId: reqId } })
    }

    let controller
    let timeout
    let timedOut = false
    const abortForDisconnect = () => {
      if (!res.writableEnded) controller?.abort()
    }

    try {
      const body = await readJson(req, SEMANTIC_MAX_BODY)
      const allowedKeys = new Set(['gateId', 'stageId', 'fields'])
      if (Object.keys(body).some((key) => !allowedKeys.has(key))
        || typeof body.gateId !== 'string'
        || typeof body.stageId !== 'string'
        || !isRecord(body.fields)) {
        return send(res, 400, { error: 'invalid-request' })
      }
      const fieldEntries = Object.entries(body.fields)
      if (fieldEntries.length === 0 || fieldEntries.some(([field, value]) => (
        !EVIDENCE_TYPES.includes(field)
        || typeof value !== 'string'
        || !hasNarrativeContent(value)
        || [...value].length > SEMANTIC_MAX_FIELD_CHARS
      ))) {
        return send(res, 400, { error: 'invalid-request' })
      }

      const semantic = createSemanticInput({
        gateId: body.gateId,
        stageId: body.stageId,
        fields: body.fields,
      })
      if (!semantic.valid) return send(res, 400, { error: 'invalid-request' })
      const input = semantic.input
      if (!isTrustedSemanticInput(input)) return send(res, 500, { error: 'server-error' })

      controller = new AbortController()
      req.once('aborted', abortForDisconnect)
      res.once('close', abortForDisconnect)

      let raw
      try {
        const provider = getSemanticProvider()
        const deadline = new Promise((_, reject) => {
          timeout = setTimeout(() => {
            timedOut = true
            controller.abort()
            reject(new Error('semantic-provider-timeout'))
          }, Math.min(semanticProviderDeadlineMs, 8_000))
        })
        raw = await Promise.race([
          Promise.resolve().then(() => provider.interpret(input, { signal: controller.signal })),
          deadline,
        ])
      } catch (error) {
        if (req.aborted || res.destroyed) return
        const code = error instanceof GeminiSemanticProviderError ? error.code : error?.code
        if (timedOut || code === 'TIMEOUT' || (code === 'CANCELLED' && controller.signal.aborted)) {
          return send(res, 504, { error: { code: 'SEMANTIC_TIMEOUT', message: 'The semantic check took too long. Scored by keywords.', requestId: reqId } })
        }
        if (code === 'INVALID_RESPONSE') {
          return send(res, 502, { error: { code: 'SEMANTIC_MALFORMED', message: "The semantic check couldn't finish. Scored by keywords.", requestId: reqId } })
        }
        if (code === 'CONFIGURATION') {
          return send(res, 503, { error: { code: 'SEMANTIC_NOT_CONFIGURED', message: "The semantic check isn't set up on this server.", requestId: reqId } })
        }
        return send(res, 503, { error: { code: 'SEMANTIC_PROVIDER_ERROR', message: "The semantic check couldn't finish. Scored by keywords.", requestId: reqId } })
      } finally {
        clearTimeout(timeout)
        req.removeListener('aborted', abortForDisconnect)
        res.removeListener('close', abortForDisconnect)
      }

      const validation = normalizeSemanticOutput(raw, input)
      if (!validation.valid) {
        return send(res, 502, { error: { code: 'SEMANTIC_MALFORMED', message: "The semantic check couldn't finish. Scored by keywords.", requestId: reqId } })
      }

      const actionStatus = validation.value.action.status
      const evidenceCount = validation.value.action.evidence.length
      const onTopic = evidenceCount > 0 || actionStatus === 'COMPLETED' || actionStatus === 'ATTEMPTED'
      const strongCodes = []
      if (evidenceCount > 0) strongCodes.push('HAS_ACTION_EVIDENCE')
      if (actionStatus === 'COMPLETED') strongCodes.push('CLEAR_COMPLETION')
      const addCodes = []
      if (actionStatus === 'UNCLEAR' || actionStatus === 'NONE' || actionStatus === 'NOT_PERFORMED') {
        addCodes.push('ADD_CONCRETE_ACTION')
      }
      if (evidenceCount === 0) addCodes.push('ADD_SPECIFIC_DETAIL')

      return send(res, 200, {
        advisory: true,
        progressionModified: false,
        onTopic,
        statusCode: `ACTION_${actionStatus}`,
        strongCodes,
        addCodes,
      })
    } catch (error) {
      if (req.aborted || res.destroyed) return
      if (error?.requestError) return send(res, error.status, { error: error.code })
      return send(res, 500, { error: 'server-error' })
    }
  }
  const handleCommitmentApi = async (req, res, url) => {
    const collectionRoute = url.pathname === '/api/commitments'
    const actionMatch = /^\/api\/commitments\/([^/]+)\/(extend|complete|abandon|recover)$/.exec(url.pathname)
    if (!collectionRoute && !actionMatch) return send(res, 404, { error: 'not-found' })

    const isRead = collectionRoute && req.method === 'GET'
    const allowedMethods = collectionRoute ? ['GET', 'POST'] : ['POST']
    if (!allowedMethods.includes(req.method)) {
      res.setHeader('allow', allowedMethods.join(', '))
      return send(res, 405, { error: 'method-not-allowed' })
    }

    const user = userFromAuth(db, req.headers.authorization)
    if (!user) return send(res, 401, { error: 'unauthorized' })
    if (!user.verifiedAt) return send(res, 403, { error: 'email-not-verified' })

    const retryAt = commitmentRateLimit(isRead, user.userId, req.socket.remoteAddress)
    if (retryAt) {
      res.setHeader('retry-after', String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))))
      return send(res, 429, { error: 'rate-limited' })
    }

    const sendServiceError = (result) => {
      const status = COMMITMENT_ERROR_STATUS.get(result.error)
      if (!status) return send(res, 500, { error: 'server-error' })
      const body = { error: result.error }
      if (result.commitment) body.commitment = publicCommitment(result.commitment)
      return send(res, status, body)
    }
    const sendServiceResult = (result, successStatus) => {
      if (!result || typeof result !== 'object') return send(res, 500, { error: 'server-error' })
      if (result.ok !== true) return sendServiceError(result)
      const body = { ok: true }
      if (result.commitment) body.commitment = publicCommitment(result.commitment)
      if (result.lateReport) body.lateReport = true
      return send(res, successStatus, body)
    }

    if (isRead) {
      const allowedQuery = new Set(['limit', 'cursor'])
      for (const key of url.searchParams.keys()) {
        if (!allowedQuery.has(key)) return send(res, 400, { error: 'invalid-request' })
      }
      if (url.searchParams.getAll('limit').length > 1 || url.searchParams.getAll('cursor').length > 1) {
        return send(res, 400, { error: 'invalid-request' })
      }
      const rawLimit = url.searchParams.get('limit')
      const limit = rawLimit === null ? 50 : Number(rawLimit)
      const cursor = url.searchParams.get('cursor')
      if ((rawLimit !== null && !/^(?:[1-9]|[1-4]\d|50)$/.test(rawLimit))
        || !Number.isInteger(limit)
        || limit < 1
        || limit > 50
        || (cursor !== null && (cursor.length === 0 || cursor.length > 512))) {
        return send(res, 400, { error: 'invalid-request' })
      }
      const overview = getCommitmentOverview(db, { userId: user.userId, limit, cursor }, { clock: commitmentClock })
      if (!overview || overview.ok === false) return sendServiceError(overview || {})
      return send(res, 200, {
        active: publicCommitment(overview.active),
        history: overview.history.map((entry) => ({
          commitment: publicCommitment(entry.commitment),
          events: entry.events,
          eventsTruncated: entry.eventsTruncated,
        })),
        nextCursor: overview.nextCursor,
      })
    }

    const contentType = req.headers['content-type'] || ''
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return send(res, 415, { error: 'unsupported-content-type' })
    }
    const body = await readJson(req, COMMITMENT_MAX_BODY)
    const idempotencyKey = req.headers['idempotency-key']
    if (!validIdempotencyKey(idempotencyKey)) return send(res, 400, { error: 'invalid-idempotency-key' })

    const action = collectionRoute ? 'accept' : actionMatch[2]
    let result
    let successStatus = 200
    if (action === 'accept' || action === 'recover') {
      const keys = ['gateId', 'questId', 'durationHours', 'timeZone']
      if (!exactKeys(body, keys)
        || typeof body.gateId !== 'string'
        || typeof body.questId !== 'string'
        || ![24, 48, 72].includes(body.durationHours)
        || typeof body.timeZone !== 'string') {
        return send(res, 400, { error: 'invalid-request' })
      }
      const input = {
        userId: user.userId,
        gateId: body.gateId,
        questId: body.questId,
        durationHours: body.durationHours,
        timeZone: body.timeZone,
        idempotencyKey,
      }
      result = action === 'accept'
        ? acceptCommitment(db, input, { clock: commitmentClock })
        : validCommitmentId(actionMatch[1])
          ? createRecoveryCommitment(db, {
            ...input,
            missedCommitmentId: actionMatch[1],
          }, { clock: commitmentClock })
          : null
      if (!result) return send(res, 400, { error: 'invalid-commitment-id' })
      successStatus = 201
    } else {
      if (!validCommitmentId(actionMatch[1])) return send(res, 400, { error: 'invalid-commitment-id' })
      const commitmentId = actionMatch[1]
      if (action === 'extend') {
        if (!exactKeys(body, ['extensionHours'])
          || !Number.isInteger(body.extensionHours)
          || body.extensionHours < 1
          || body.extensionHours > 24) {
          return send(res, 400, { error: 'invalid-request' })
        }
        result = extendCommitment(db, {
          userId: user.userId,
          commitmentId,
          extensionHours: body.extensionHours,
          idempotencyKey,
        }, { clock: commitmentClock })
      } else {
        if (!exactKeys(body, [])) return send(res, 400, { error: 'invalid-request' })
        const input = { userId: user.userId, commitmentId, idempotencyKey }
        result = action === 'complete'
          ? recordCompletion(db, input, { clock: commitmentClock })
          : abandonCommitment(db, input, { clock: commitmentClock })
      }
    }
    return sendServiceResult(result, successStatus)
  }
  const link = (page, token) => `${appUrl.replace(/\/$/, '')}/#/${page}?token=${token}`
  const mail = async (to, msg) => delivery.send({ to, ...msg })
  const deliveryInfo = (r = {}) => ({ provider: r.provider || delivery.kind || 'unknown', status: r.status || 'accepted', messageId: r.messageId || null })
  const sendVerification = (u) => {
    const challenge = createVerificationChallenge(db, u.userId, undefined, otpVerifierSecret)
    const verificationLink = link('verify', challenge.linkToken)
    return mail(u.email, tpl.verifyEmail({ name: u.username, link: verificationLink, otp: challenge.otp }))
  }
  const me = (u) => ({ username: u.username, email: u.email, verified: Boolean(u.verifiedAt) })
  const STATUS = { 'invalid-credentials': 401, 'username-taken': 409, 'email-taken': 409 }

  return async (req, res) => {
    res._requestId = crypto.randomUUID()
    try {
      const url = new URL(req.url, 'http://x')
      const route = `${req.method} ${url.pathname}`
      if (route === 'GET /' || route === 'GET /api') return send(res, 200, API_INDEX)
      if (!url.pathname.startsWith('/api/')) return serveStatic(staticDir, url.pathname, res)
      if (route === 'GET /api/health') return send(res, 200, { ok: true })
      if (url.pathname === '/api/semantic/status') return await handleSemanticStatus(req, res)
      if (url.pathname === '/api/semantic-analysis') return await handleSemanticAnalysis(req, res)
      if (url.pathname === '/api/semantic-advisory') return await handleSemanticAdvisory(req, res)
      if (url.pathname === '/api/commitments' || url.pathname.startsWith('/api/commitments/')) {
        return await handleCommitmentApi(req, res, url)
      }

      const publicAuth = ['POST /api/auth/register', 'POST /api/auth/login', 'POST /api/auth/verify', 'POST /api/auth/forgot', 'POST /api/auth/reset']
      if (publicAuth.includes(route)) {
        if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
        const body = await readJson(req)
        if (route.endsWith('/register') || route.endsWith('/login')) {
          const r = route.endsWith('/register') ? registerUser(db, body.username, body.password, body.email) : verifyUser(db, body.username, body.password)
          if (r.error) return send(res, STATUS[r.error] || 400, { error: r.error })
          if (route.endsWith('/register')) {
            let emailDelivery
            try { emailDelivery = await sendVerification(r) } catch (error) {
              allowVerificationRetry(db, r.userId)
              const category = error instanceof EmailDeliveryError ? error.category : 'unknown'
              return send(res, 503, { error: 'email-delivery-failed', category })
            }
            return send(res, 200, { token: issueToken(db, r.userId, sessionTtlSeconds), ...me(r), emailDelivery: deliveryInfo(emailDelivery) })
          }
          return send(res, 200, { token: issueToken(db, r.userId, sessionTtlSeconds), ...me(r) })
        }
        if (route.endsWith('/forgot')) { // same response whether or not the account exists
          const u = findByEmail(db, body.email)
          if (u) {
            try { await mail(u.email, tpl.resetEmail({ name: u.username, link: link('reset', createEmailToken(db, u.userId, 'reset', 3600e3)) })) } catch { /* preserve non-enumeration */ }
          }
          return send(res, 200, { ok: true })
        }
        if (route.endsWith('/verify')) {
          const uid = consumeVerificationLink(db, body.token)
          if (!uid) return send(res, 400, { error: 'invalid-or-expired' })
          return send(res, 200, { ok: true, verified: true })
        }
        if (!validPassword(body.password)) return send(res, 400, { error: 'weak-password' })
        const uid = consumeEmailToken(db, body.token, 'reset')
        if (!uid) return send(res, 400, { error: 'invalid-or-expired' })
        setPassword(db, uid, body.password)
        markVerified(db, uid) // clicking the emailed link proves ownership
        const u = getUser(db, uid)
        if (u?.email) { try { await mail(u.email, tpl.passwordChangedEmail({ name: u.username })) } catch { /* password reset already succeeded */ } }
        return send(res, 200, { ok: true })
      }

      const user = userFromAuth(db, req.headers.authorization)
      if (!user) return send(res, 401, { error: 'unauthorized' })

      if (route === 'POST /api/auth/logout') { revoke(db, req.headers.authorization); return send(res, 200, { ok: true }) }
      if (route === 'GET /api/me') return send(res, 200, me(user))
      if (route === 'POST /api/auth/verify-otp') {
        if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
        const result = consumeVerificationCode(db, user.userId, (await readJson(req)).code, otpVerifierSecret)
        if (!result.ok) return send(res, result.error === 'too-many-attempts' ? 429 : 400, { error: result.error })
        return send(res, 200, { ok: true, verified: true })
      }
      if (route === 'POST /api/auth/resend') {
        if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
        if (!user.email) return send(res, 400, { error: 'bad-email' })
        if (user.verifiedAt) return send(res, 200, { ok: true, alreadyVerified: true })
        if (!verificationResendAllowed(db, user.userId)) return send(res, 429, { error: 'resend-cooldown' })
        let emailDelivery
        try { emailDelivery = await sendVerification(user) } catch (error) {
          allowVerificationRetry(db, user.userId)
          const category = error instanceof EmailDeliveryError ? error.category : 'unknown'
          return send(res, 503, { error: 'email-delivery-failed', category })
        }
        return send(res, 200, { ok: true, emailDelivery: deliveryInfo(emailDelivery) })
      }
      if (route === 'POST /api/auth/email') {
        if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
        const r = setEmail(db, user.userId, (await readJson(req)).email)
        if (r.error) return send(res, STATUS[r.error] || 400, { error: r.error })
        try { await sendVerification({ ...user, email: r.email }) } catch (error) {
          allowVerificationRetry(db, user.userId)
          const category = error instanceof EmailDeliveryError ? error.category : 'unknown'
          return send(res, 503, { error: 'email-delivery-failed', category })
        }
        return send(res, 200, { ok: true, email: r.email, verified: false })
      }
      if (route === 'GET /api/save') {
        const row = db.prepare('select state, updated_at, revision, device_id from saves where user_id=?').get(user.userId)
        return send(res, 200, row ? { state: JSON.parse(row.state), updatedAt: row.updated_at, revision: row.revision, deviceId: row.device_id } : { state: null, revision: 0 })
      }
      if (route === 'PUT /api/save') {
        // Optimistic concurrency: a write is accepted only if the client saw the latest revision.
        // A stale device can therefore never silently overwrite newer progress; it must choose explicitly (force).
        const { state, baseRevision, force, deviceId } = await readJson(req)
        if (!validateLoadedState(state)) return send(res, 400, { error: 'invalid-state' })
        if (!force && !Number.isInteger(baseRevision)) return send(res, 400, { error: 'base-revision-required' })
        const at = new Date().toISOString()
        const dev = typeof deviceId === 'string' ? deviceId.slice(0, 64) : null
        const row = db.prepare('select revision, updated_at, device_id from saves where user_id=?').get(user.userId)
        let changed
        if (!row) {
          changed = db.prepare('insert into saves(user_id,state,updated_at,revision,device_id) values(?,?,?,1,?) on conflict(user_id) do nothing').run(user.userId, JSON.stringify(state), at, dev).changes
        } else if (force) {
          changed = db.prepare('update saves set state=?, updated_at=?, revision=revision+1, device_id=? where user_id=?').run(JSON.stringify(state), at, dev, user.userId).changes
        } else {
          changed = db.prepare('update saves set state=?, updated_at=?, revision=revision+1, device_id=? where user_id=? and revision=?').run(JSON.stringify(state), at, dev, user.userId, baseRevision).changes
        }
        if (!changed) {
          const cur = db.prepare('select revision, updated_at, device_id from saves where user_id=?').get(user.userId)
          return send(res, 409, { error: 'conflict', serverRevision: cur.revision, updatedAt: cur.updated_at, deviceId: cur.device_id })
        }
        const cur = db.prepare('select revision from saves where user_id=?').get(user.userId)
        return send(res, 200, { ok: true, updatedAt: at, revision: cur.revision })
      }
      if (route === 'POST /api/coach') {
        if (!user.verifiedAt) return send(res, 403, { error: 'email-not-verified' })
        const { question, gateId } = await readJson(req)
        const q = String(question || '').trim().slice(0, 500)
        if (q.length < 3) return send(res, 400, { error: 'question-too-short' })
        const provider = getProvider()
        return send(res, 200, { ...(await provider.answer({ question: q, passages: search(q, { gateId }), context: { gateId } })), provider: provider.name })
      }
      return send(res, 404, { error: 'not-found' })
    } catch (error) {
      if (req.aborted || res.destroyed) return
      if (error?.requestError) return send(res, error.status, { error: error.code })
      return send(res, 500, { error: 'server-error' })
    }
  }
}

async function serveStatic(dir, pathname, res) {
  if (!dir) { res.writeHead(404); return res.end() }
  const file = path.join(dir, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ''))
  const target = file.startsWith(dir) && path.extname(file) ? file : path.join(dir, 'index.html')
  try {
    const data = await readFile(target)
    res.writeHead(200, { 'content-type': MIME[path.extname(target)] || 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(404); res.end()
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  if (process.env.NODE_ENV === 'production') assertEmailConfig()
  const port = Number(process.env.PORT) || 8787
  const staticDir = path.resolve('dist')
  http.createServer(createApp({ staticDir })).listen(port, () => console.log(`Mythic Levels API on http://localhost:${port}`))
}
