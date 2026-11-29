import { userFromAuth } from '../../auth.js'
import { asClock } from '../../platform/clock.js'
import { getUsageCount, incrementUsageCount } from '../../platform/usageCounters.js'
import { EVIDENCE_TYPES } from '@/data/requirements/schemaV1'
import {
  createSemanticInput,
  isTrustedSemanticInput,
  normalizeSemanticOutput,
} from '@/services/evaluation/semanticContract'
import { GeminiSemanticProviderError } from '../../geminiSemanticProvider.js'

export const SEMANTIC_MAX_BODY = 16 * 1024
export const SEMANTIC_MAX_FIELD_CHARS = 2000
export const DEFAULT_SEMANTIC_DAILY_USER_CAP = 20

const isRecord = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const hasNarrativeContent = (value) => typeof value === 'string' && value.trim().length >= 8
const safeModelName = (name) => {
  if (typeof name !== 'string') return 'gemini-3.5-flash-lite'
  const trimmed = name.trim()
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(trimmed) ? trimmed : 'gemini-3.5-flash-lite'
}

export async function handleSemanticRoute({
  req,
  res,
  url,
  db,
  clock,
  semanticLabEnv,
  semanticLabEnabled,
  semanticDeveloperIds,
  semanticInFlight,
  semanticRateLimited,
  getSemanticProvider,
  semanticProviderDeadlineMs,
  semanticDailyUserCap = DEFAULT_SEMANTIC_DAILY_USER_CAP,
  readJson,
  send,
}) {
  const reqId = res._requestId
  const clk = asClock(clock)

  if (url.pathname === '/api/semantic/status') {
    if (req.method !== 'GET') {
      res.setHeader('allow', 'GET')
      return send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.', requestId: reqId } })
    }
    if (req.headers.authorization) {
      const user = userFromAuth(db, req.headers.authorization, clk)
      if (!user) {
        return send(res, 401, { error: { code: 'SEMANTIC_SESSION_EXPIRED', message: 'Please sign in again to use the semantic check.', requestId: reqId } })
      }
    }
    const configured = Boolean(typeof semanticLabEnv.GEMINI_API_KEY === 'string' && semanticLabEnv.GEMINI_API_KEY.trim())
    const model = safeModelName(
      typeof semanticLabEnv.GEMINI_MODEL === 'string' && semanticLabEnv.GEMINI_MODEL.trim()
        ? semanticLabEnv.GEMINI_MODEL.trim()
        : 'gemini-3.5-flash-lite',
    )
    return send(res, 200, {
      configured,
      consent: null,
      model,
      lastOutcome: null,
    })
  }

  if (url.pathname === '/api/semantic-analysis') {
    if (semanticLabEnv.NODE_ENV !== 'development') return send(res, 404, { error: 'not-found' })
    if (!semanticLabEnabled) return send(res, 503, { error: 'semantic-lab-unavailable' })
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      return send(res, 405, { error: 'method-not-allowed' })
    }

    const user = userFromAuth(db, req.headers.authorization, clk)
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

  if (url.pathname === '/api/semantic-advisory') {
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      return send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.', requestId: reqId } })
    }

    // Require bearer token (remove optional-bearer behaviour)
    if (!req.headers.authorization) {
      return send(res, 401, { error: { code: 'SEMANTIC_SESSION_EXPIRED', message: 'Please sign in again to use the semantic check.', requestId: reqId } })
    }
    const user = userFromAuth(db, req.headers.authorization, clk)
    if (!user) {
      return send(res, 401, { error: { code: 'SEMANTIC_SESSION_EXPIRED', message: 'Please sign in again to use the semantic check.', requestId: reqId } })
    }

    const contentType = req.headers['content-type'] || ''
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return send(res, 415, { error: { code: 'UNSUPPORTED_CONTENT_TYPE', message: 'Unsupported content type.', requestId: reqId } })
    }

    // Stored consent check (user_settings.semantic_consent)
    let semanticConsent = false
    try {
      const row = db.prepare('select semantic_consent from user_settings where user_id=?').get(user.userId)
      semanticConsent = Boolean(row?.semantic_consent)
    } catch {
      semanticConsent = false
    }
    if (!semanticConsent) {
      return send(res, 403, { error: { code: 'SEMANTIC_CONSENT_OFF', message: 'Semantic check is off. Scored by keywords and structure.', requestId: reqId } })
    }

    // Per-account daily cap via usage_counters
    const dateKey = clk.iso().slice(0, 10)
    const usedToday = getUsageCount(db, user.userId, 'semantic-advisory', dateKey)
    if (usedToday >= semanticDailyUserCap) {
      res.setHeader('retry-after', '3600')
      return send(res, 429, { error: { code: 'SEMANTIC_RATE_LIMITED', message: "You've used today's semantic checks.", requestId: reqId } })
    }

    // IP rate limit
    const ipKey = req.socket.remoteAddress || 'unknown'
    const isIpLimited = semanticRateLimited(user.userId, ipKey)
    if (isIpLimited) {
      res.setHeader('retry-after', '60')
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
        // Count every call that reaches the provider toward the daily cap
        incrementUsageCount(db, user.userId, 'semantic-advisory', dateKey, clk.iso ? clk.iso() : clk)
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

  return false
}
