export const EXCEPTION_CODES = Object.freeze({
  SEMANTIC_UNAVAILABLE: 'SEMANTIC_UNAVAILABLE',
  SEMANTIC_CONSENT_OFF: 'SEMANTIC_CONSENT_OFF',
  SEMANTIC_NOT_CONFIGURED: 'SEMANTIC_NOT_CONFIGURED',
  SEMANTIC_SESSION_EXPIRED: 'SEMANTIC_SESSION_EXPIRED',
  SEMANTIC_RATE_LIMITED: 'SEMANTIC_RATE_LIMITED',
  SEMANTIC_TIMEOUT: 'SEMANTIC_TIMEOUT',
  SEMANTIC_PROVIDER_ERROR: 'SEMANTIC_PROVIDER_ERROR',
  SEMANTIC_MALFORMED: 'SEMANTIC_MALFORMED',
  SEMANTIC_DISABLED: 'SEMANTIC_DISABLED',
  SYNC_FAILED: 'SYNC_FAILED',
  STORAGE_UNAVAILABLE: 'STORAGE_UNAVAILABLE',
  RITUAL_TIMING_MISMATCH: 'RITUAL_TIMING_MISMATCH',
  ATMOSPHERE_TOKEN_MISSING: 'ATMOSPHERE_TOKEN_MISSING',
  UNKNOWN: 'UNKNOWN',
})

const VALID_CODES = new Set(Object.values(EXCEPTION_CODES))
const VALID_SEVERITIES = new Set(['info', 'warn', 'error'])
const ENUM_TOKEN_RE = /^[A-Z][A-Z0-9_]{0,47}$/
const REQUEST_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/
const STORAGE_KEY = 'mythic_proof_exceptions_v1'
export const MAX_EXCEPTIONS = 50

let buffer = loadFromSession()
const listeners = new Set()

function getSessionStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.sessionStorage ? globalThis.sessionStorage : null
  } catch {
    return null
  }
}

function loadFromSession() {
  const ss = getSessionStorage()
  if (!ss) return []
  try {
    const raw = ss.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.slice(-MAX_EXCEPTIONS) : []
  } catch {
    return []
  }
}

function saveToSession(entries) {
  const ss = getSessionStorage()
  if (!ss) return
  try {
    ss.setItem(STORAGE_KEY, JSON.stringify(entries))
  } catch {
    // sessionStorage may be full or restricted; in-memory buffer still holds entries
  }
}

function validateDetail(detail) {
  if (detail === undefined) return undefined
  if (detail === null || typeof detail !== 'object' || Array.isArray(detail)) {
    throw new TypeError('Exception detail must be a plain object')
  }
  const clean = {}
  for (const [key, value] of Object.entries(detail)) {
    if (typeof value === 'boolean') {
      clean[key] = value
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new TypeError(`Exception detail "${key}" must be a finite number`)
      }
      clean[key] = value
    } else if (typeof value === 'string') {
      if (!ENUM_TOKEN_RE.test(value)) {
        throw new TypeError(`Exception detail "${key}" must be an UPPER_SNAKE_CASE enum token, not free text`)
      }
      clean[key] = value
    } else {
      throw new TypeError(`Exception detail "${key}" may only contain enum tokens, numbers, or booleans`)
    }
  }
  return clean
}

/**
 * Record a structured runtime exception in the in-memory + sessionStorage ring buffer (last 50).
 * Rejects free text and player text in `detail`.
 */
export function reportException({ feature, code, severity = 'error', requestId, detail } = {}) {
  if (typeof feature !== 'string' || !feature.trim()) {
    throw new TypeError('Exception feature id is required')
  }
  if (!VALID_CODES.has(code)) {
    throw new TypeError(`Unknown exception code: ${String(code)}`)
  }
  if (!VALID_SEVERITIES.has(severity)) {
    throw new TypeError(`Invalid severity: ${String(severity)}`)
  }
  if (requestId !== undefined && (typeof requestId !== 'string' || !REQUEST_ID_RE.test(requestId))) {
    throw new TypeError('Invalid requestId')
  }
  const cleanDetail = validateDetail(detail)
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    feature: feature.trim(),
    code,
    severity,
    ...(requestId ? { requestId } : {}),
    ...(cleanDetail ? { detail: cleanDetail } : {}),
  }
  buffer = [...buffer, entry].slice(-MAX_EXCEPTIONS)
  saveToSession(buffer)
  for (const fn of listeners) fn(buffer)
  return entry
}

export function getExceptions() {
  return [...buffer]
}

export function getLatestExceptionFor(featureId) {
  for (let i = buffer.length - 1; i >= 0; i--) {
    if (buffer[i].feature === featureId) return buffer[i]
  }
  return null
}

export function clearExceptions() {
  buffer = []
  saveToSession(buffer)
  for (const fn of listeners) fn(buffer)
}

export function subscribeExceptions(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
