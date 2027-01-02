import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDb } from './db.js'
import { registerUser, verifyUser, issueToken, userFromAuth, revoke, createEmailToken, createVerificationChallenge, verificationResendAllowed, allowVerificationRetry, consumeVerificationCode, consumeVerificationLink, consumeEmailToken, markVerified, setPassword, setEmail, findByEmail, getUser, validPassword } from './auth.js'
import { requireOtpVerifierSecret, resolveSessionTtlSeconds } from './securityConfig.js'
import { createEmailProvider, assertEmailConfig, EmailDeliveryError } from './emailService.js'
import * as tpl from './emailTemplates.js'
import { handleAuthRoute } from './modules/auth/routes.js'
import { handleSaveRoute } from './modules/save/routes.js'
import { handleCommitmentRoute } from './modules/commitments/routes.js'
import { handleSemanticRoute } from './modules/semantic/routes.js'
import { handleCoachRoute } from './modules/coach/routes.js'
import { handleSettingsRoute } from './modules/settings/routes.js'
import { handleProgressionRoute } from './modules/progression/routes.js'
import { handleDevConsoleRoute, isDevConsoleEnabled } from './devconsole/routes.js'
import { getDevDb } from './devconsole/devDb.js'
import { send } from './http/envelope.js'
import { asClock, systemClock } from './platform/clock.js'
import { flushAdminNotifyOutbox, getAdminNotifyConfig, startAdminNotifyOutboxTimer } from './modules/adminNotify/service.js'
import { createGeminiSemanticProvider } from './geminiSemanticProvider.js'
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
    { method: 'POST', path: '/api/auth/google', access: 'public', description: 'Sign in with Google.' },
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
    { method: 'GET', path: '/api/settings', access: 'bearer', description: 'Get user preferences and AI consent.' },
    { method: 'PUT', path: '/api/settings', access: 'bearer', description: 'Update user preferences and AI consent.' },
    { method: 'POST', path: '/api/coach', access: 'verified-bearer', description: 'Ask the Coach a question.' },
    { method: 'GET', path: '/api/commitments', access: 'verified-bearer', description: 'Get the current commitment and history.' },
    { method: 'POST', path: '/api/commitments', access: 'verified-bearer', description: 'Accept a commitment.' },
    { method: 'POST', path: '/api/commitments/:id/extend', access: 'verified-bearer', description: 'Extend an active commitment.' },
    { method: 'POST', path: '/api/commitments/:id/complete', access: 'verified-bearer', description: 'Report commitment completion.' },
    { method: 'POST', path: '/api/commitments/:id/abandon', access: 'verified-bearer', description: 'Abandon an active commitment.' },
    { method: 'POST', path: '/api/commitments/:id/recover', access: 'verified-bearer', description: 'Accept a recovery commitment.' },
    { method: 'GET', path: '/api/semantic/status', access: 'public', description: 'Check semantic provider configuration status.' },
    { method: 'POST', path: '/api/semantic-advisory', access: 'bearer', description: 'Get non-binding advisory semantic feedback.' },
    { method: 'POST', path: '/api/semantic-analysis', access: 'verified-bearer', description: 'Developer-only semantic evaluation lab.' },
    { method: 'GET', path: '/api/progression/health', access: 'bearer', description: 'Get live AI evaluator and quest generator status.' },
    { method: 'GET', path: '/api/progression/today', access: 'bearer', description: 'Get server-owned daily progression summary.' },
    { method: 'POST', path: '/api/progression/stage-submissions', access: 'bearer', description: 'Submit a stage attempt to server-owned progression.' },
    { method: 'POST', path: '/api/progression/quests/accept', access: 'bearer', description: 'Accept a server-owned daily quest slot and start its server timer.' },
    { method: 'POST', path: '/api/progression/quests/restart', access: 'bearer', description: 'Restart a lapsed daily quest into re-entry state.' },
    { method: 'POST', path: '/api/progression/quests/complete', access: 'bearer', description: 'Complete a server-owned daily quest slot after minimum sitting time.' },
  ],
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
  semanticDailyUserCap = 20,
  clock: customClock = null,
  commitmentClock = customClock || (() => new Date()),
  commitmentRateLimits = DEFAULT_COMMITMENT_RATE_LIMITS,
  coachProvider: injectedCoachProvider = null,
  progressionApprovalOverride = null,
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

  const allowedOrigins = String(semanticLabEnv?.CORS_ORIGIN || semanticLabEnv?.FRONTEND_URL || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)

  const normalizedOutboxClock = asClock(commitmentClock)
  let lastOutboxCheckMs = normalizedOutboxClock.nowMs()
  let outboxFlushInFlight = false

  return async (req, res) => {
    res._requestId = crypto.randomUUID()
    const reqOrigin = typeof req.headers?.origin === 'string' ? req.headers.origin.trim().replace(/\/+$/, '') : ''
    if (reqOrigin && (allowedOrigins.includes('*') || allowedOrigins.includes(reqOrigin))) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigins.includes('*') ? '*' : reqOrigin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key')
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    try {
      const url = new URL(req.url, 'http://x')
      const route = `${req.method} ${url.pathname}`

      if (url.pathname === '/__dev' || url.pathname.startsWith('/__dev/')) {
        const devHandled = await handleDevConsoleRoute({
          req,
          res,
          url,
          env: semanticLabEnv,
          manifest: API_INDEX,
          clock: commitmentClock,
          semanticProvider,
          readJson,
          send,
        })
        if (devHandled !== false) return
      }

      let activeDb = db
      if (req.headers.authorization && isDevConsoleEnabled(semanticLabEnv)) {
        try {
          const devDb = getDevDb(semanticLabEnv.DEV_DB_PATH || ':memory:')
          const devUser = userFromAuth(devDb, req.headers.authorization, commitmentClock)
          if (devUser) {
            activeDb = devDb
          }
        } catch {
          // ignore devDb lookup errors
        }
      }

      const adminCfg = getAdminNotifyConfig(semanticLabEnv)
      const nowMs = normalizedOutboxClock.nowMs()
      if (adminCfg.enabled && !outboxFlushInFlight && nowMs - lastOutboxCheckMs >= 60_000) {
        lastOutboxCheckMs = nowMs
        outboxFlushInFlight = true
        try {
          await flushAdminNotifyOutbox({
            db: activeDb,
            delivery,
            clock: normalizedOutboxClock,
            env: semanticLabEnv,
          })
        } catch {
          // Best-effort outbox retry
        } finally {
          outboxFlushInFlight = false
        }
      }

      if (route === 'GET /' || route === 'GET /api') return send(res, 200, API_INDEX)
      if (!url.pathname.startsWith('/api/')) return serveStatic(staticDir, url.pathname, res)
      if (route === 'GET /api/health') return send(res, 200, { ok: true })
      if (url.pathname === '/api/semantic/status' || url.pathname === '/api/semantic-analysis' || url.pathname === '/api/semantic-advisory') {
        return await handleSemanticRoute({
          req,
          res,
          url,
          db: activeDb,
          clock: commitmentClock,
          semanticLabEnv,
          semanticLabEnabled,
          semanticDeveloperIds,
          semanticInFlight,
          semanticRateLimited,
          getSemanticProvider,
          semanticProviderDeadlineMs,
          semanticDailyUserCap,
          readJson,
          send,
        })
      }
      if (url.pathname === '/api/commitments' || url.pathname.startsWith('/api/commitments/')) {
        return await handleCommitmentRoute({
          req,
          res,
          url,
          db: activeDb,
          clock: commitmentClock,
          commitmentRateLimit,
          readJson,
          send,
        })
      }

      const authHandled = await handleAuthRoute({
        req,
        res,
        route,
        db: activeDb,
        clock: commitmentClock,
        sessionTtlSeconds,
        otpVerifierSecret,
        appUrl,
        delivery,
        env: semanticLabEnv,
        limited,
        readJson,
        send,
      })
      if (authHandled !== false) return

      const user = userFromAuth(activeDb, req.headers.authorization, commitmentClock)
      if (!user) return send(res, 401, { error: 'unauthorized' })
      const saveHandled = await handleSaveRoute({
        req,
        res,
        route,
        user,
        db: activeDb,
        clock: commitmentClock,
        env: semanticLabEnv,
        readJson,
        send,
      })
      if (saveHandled !== false) return
      const progressionHandled = await handleProgressionRoute({
        req,
        res,
        route,
        user,
        db: activeDb,
        clock: commitmentClock,
        env: semanticLabEnv,
        delivery,
        getSemanticProvider,
        approvalOverride: progressionApprovalOverride,
        readJson,
        send,
      })
      if (progressionHandled !== false) return
      const settingsHandled = await handleSettingsRoute({
        req,
        res,
        route,
        user,
        db: activeDb,
        clock: commitmentClock,
        readJson,
        send,
      })
      if (settingsHandled !== false) return
      const coachHandled = await handleCoachRoute({
        req,
        res,
        route,
        user,
        db: activeDb,
        clock: commitmentClock,
        env: semanticLabEnv,
        readJson,
        send,
        coachProvider: injectedCoachProvider,
      })
      if (coachHandled !== false) return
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
  const sharedDb = openDb(undefined, resolveSessionTtlSeconds(), systemClock)
  const sharedDelivery = createEmailProvider()
  const app = createApp({ db: sharedDb, emailProvider: sharedDelivery, staticDir })
  startAdminNotifyOutboxTimer({ db: sharedDb, delivery: sharedDelivery, clock: systemClock })
  http.createServer(app).listen(port, () => console.log(`Mythic Levels API on http://localhost:${port}`))
}
