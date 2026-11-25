import { EXCEPTION_CODES, reportException } from '@/proof/exceptions'

export const ADVISORY_TIMEOUT_MS = 8_000

export const STRONG_MESSAGES = Object.freeze({
  HAS_ACTION_EVIDENCE: 'You named a concrete action from your practice.',
  CLEAR_COMPLETION: 'Your reflection clearly describes completing the stage task.',
})

export const ADD_MESSAGES = Object.freeze({
  ADD_CONCRETE_ACTION: 'Next time, add one specific action you took in the moment.',
  ADD_SPECIFIC_DETAIL: 'Add a brief detail about when or how you applied the practice.',
})

const VALID_STATUS_CODES = new Set([
  'ACTION_COMPLETED',
  'ACTION_ATTEMPTED',
  'ACTION_NOT_PERFORMED',
  'ACTION_UNCLEAR',
  'ACTION_NONE',
])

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
      code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE,
      severity: 'warn',
      detail: { reason: 'NO_FETCH' },
    })
    return { ok: false, code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE }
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

    if (!res.ok) {
      const code = res.status === 503 || res.status === 404
        ? EXCEPTION_CODES.SEMANTIC_DISABLED
        : EXCEPTION_CODES.SEMANTIC_UNAVAILABLE
      reportException({
        feature: 'P-B7-03',
        code,
        severity: 'warn',
        detail: { status: res.status },
      })
      return { ok: false, code }
    }

    const data = await res.json().catch(() => null)
    if (!isValidAdvisoryResponse(data)) {
      reportException({
        feature: 'P-B7-03',
        code: EXCEPTION_CODES.SEMANTIC_MALFORMED,
        severity: 'error',
      })
      return { ok: false, code: EXCEPTION_CODES.SEMANTIC_MALFORMED }
    }

    return { ok: true, advisory: mapAdvisoryCodes(data) }
  } catch (error) {
    const isTimeout = error?.name === 'AbortError' || error?.name === 'TimeoutError'
    reportException({
      feature: 'P-B7-03',
      code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE,
      severity: 'warn',
      detail: { reason: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR' },
    })
    return { ok: false, code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE }
  } finally {
    clearTimeout(timer)
  }
}
