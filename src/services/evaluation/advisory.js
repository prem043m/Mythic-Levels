import { EXCEPTION_CODES, reportException } from '@/proof/exceptions'
import { ROUTES } from '@/config/routes'

export const ADVISORY_TIMEOUT_MS = 8_000

export const STRONG_MESSAGES = Object.freeze({
  HAS_ACTION_EVIDENCE: 'You named a concrete action from your practice.',
  CLEAR_COMPLETION: 'Your reflection clearly describes completing the stage task.',
})

export const ADD_MESSAGES = Object.freeze({
  ADD_CONCRETE_ACTION: 'Next time, add one specific action you took in the moment.',
  ADD_SPECIFIC_DETAIL: 'Add a brief detail about when or how you applied the practice.',
})

/**
 * Authored player copy & next action for each Section 5 semantic status code.
 */
export const SEMANTIC_STATUS_COPY = Object.freeze({
  [EXCEPTION_CODES.SEMANTIC_CONSENT_OFF]: {
    message: 'Semantic check is off. Scored by keywords and structure.',
    actionLabel: 'Settings',
    actionTo: ROUTES.settings,
  },
  [EXCEPTION_CODES.SEMANTIC_NOT_CONFIGURED]: {
    message: "The semantic check isn't set up on this server.",
    actionLabel: null,
    actionTo: null,
  },
  [EXCEPTION_CODES.SEMANTIC_SESSION_EXPIRED]: {
    message: 'Please sign in again to use the semantic check.',
    actionLabel: 'Sign in',
    actionTo: ROUTES.settings,
  },
  [EXCEPTION_CODES.SEMANTIC_RATE_LIMITED]: {
    message: "You've used today's semantic checks.",
    actionLabel: null,
    actionTo: null,
  },
  [EXCEPTION_CODES.SEMANTIC_TIMEOUT]: {
    message: 'The semantic check took too long. Scored by keywords.',
    actionLabel: 'Retry',
    actionType: 'retry',
  },
  [EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR]: {
    message: "The semantic check couldn't finish. Scored by keywords.",
    actionLabel: 'Retry',
    actionType: 'retry',
  },
  [EXCEPTION_CODES.SEMANTIC_MALFORMED]: {
    message: "The semantic check couldn't finish. Scored by keywords.",
    actionLabel: null,
    actionTo: null,
  },
})

const VALID_STATUS_CODES = new Set([
  'ACTION_COMPLETED',
  'ACTION_ATTEMPTED',
  'ACTION_NOT_PERFORMED',
  'ACTION_UNCLEAR',
  'ACTION_NONE',
])

const SERVER_TO_EXCEPTION = Object.freeze({
  SEMANTIC_CONSENT_OFF: EXCEPTION_CODES.SEMANTIC_CONSENT_OFF,
  SEMANTIC_NOT_CONFIGURED: EXCEPTION_CODES.SEMANTIC_NOT_CONFIGURED,
  SEMANTIC_SESSION_EXPIRED: EXCEPTION_CODES.SEMANTIC_SESSION_EXPIRED,
  SEMANTIC_RATE_LIMITED: EXCEPTION_CODES.SEMANTIC_RATE_LIMITED,
  SEMANTIC_TIMEOUT: EXCEPTION_CODES.SEMANTIC_TIMEOUT,
  SEMANTIC_PROVIDER_ERROR: EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR,
  SEMANTIC_MALFORMED: EXCEPTION_CODES.SEMANTIC_MALFORMED,
})

export function mapHttpErrorToSemanticCode(status, serverCode) {
  if (serverCode && SERVER_TO_EXCEPTION[serverCode]) return SERVER_TO_EXCEPTION[serverCode]
  if (status === 401) return EXCEPTION_CODES.SEMANTIC_SESSION_EXPIRED
  if (status === 429) return EXCEPTION_CODES.SEMANTIC_RATE_LIMITED
  if (status === 504) return EXCEPTION_CODES.SEMANTIC_TIMEOUT
  if (status === 502) return EXCEPTION_CODES.SEMANTIC_MALFORMED
  if (status === 503 || status === 404) return EXCEPTION_CODES.SEMANTIC_NOT_CONFIGURED
  return EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR
}

export function isValidAdvisoryResponse(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  if (data.advisory !== true || data.progressionModified !== false) return false
  if (typeof data.onTopic !== 'boolean') return false
  if (!VALID_STATUS_CODES.has(data.statusCode)) return false
  if (!Array.isArray(data.strongCodes) || !Array.isArray(data.addCodes)) return false
  return true
}

export function mapAdvisoryCodes(data) {
  return {
    onTopic: data.onTopic,
    strong: data.strongCodes.map((c) => STRONG_MESSAGES[c]).filter(Boolean),
    toAdd: data.addCodes.map((c) => ADD_MESSAGES[c]).filter(Boolean),
  }
}

/**
 * Requests non-binding advisory feedback from the server after a stage submission.
 * Never logs or persists player text and never modifies progression or rewards.
 */
export async function requestSemanticAdvisory({
  gateId,
  stageId,
  fields,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  timeoutMs = ADVISORY_TIMEOUT_MS,
} = {}) {
  if (!fetchImpl) {
    reportException({
      feature: 'P-B7-03',
      code: EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR,
      severity: 'warn',
      detail: { reason: 'NO_FETCH' },
    })
    return { ok: false, code: EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl('/api/semantic-advisory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gateId, stageId, fields }),
      signal: controller.signal,
    })

    const requestId = res.headers?.get?.('x-request-id') || undefined
    if (!res.ok) {
      const errBody = await res.json().catch(() => null)
      const serverCode = errBody?.error?.code || errBody?.errorEnvelope?.code
      const code = mapHttpErrorToSemanticCode(res.status, serverCode)
      reportException({
        feature: 'P-B7-03',
        code,
        severity: 'warn',
        ...(requestId ? { requestId } : {}),
        detail: { status: res.status },
      })
      return { ok: false, code, requestId }
    }

    const data = await res.json().catch(() => null)
    if (!isValidAdvisoryResponse(data)) {
      reportException({
        feature: 'P-B7-03',
        code: EXCEPTION_CODES.SEMANTIC_MALFORMED,
        severity: 'error',
        ...(requestId ? { requestId } : {}),
      })
      return { ok: false, code: EXCEPTION_CODES.SEMANTIC_MALFORMED, requestId }
    }

    return { ok: true, advisory: mapAdvisoryCodes(data) }
  } catch (error) {
    const isTimeout = error?.name === 'AbortError' || error?.name === 'TimeoutError'
    const code = isTimeout ? EXCEPTION_CODES.SEMANTIC_TIMEOUT : EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR
    reportException({
      feature: 'P-B7-03',
      code,
      severity: 'warn',
      detail: { reason: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR' },
    })
    return { ok: false, code }
  } finally {
    clearTimeout(timer)
  }
}
