const AUTH_KEY = 'mythic-levels:auth'
const API_BASE = typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE
  ? String(import.meta.env.VITE_API_BASE).trim().replace(/\/+$/, '')
  : ''

export function getAuth() {
  try { return JSON.parse(window.localStorage.getItem(AUTH_KEY)) } catch { return null }
}
export function getDeviceId() {
  try {
    let id = window.localStorage.getItem('mythic-levels:device')
    if (!id) { id = crypto.randomUUID(); window.localStorage.setItem('mythic-levels:device', id) }
    return id
  } catch { return 'unknown' }
}
export function setAuth(auth) {
  try { auth ? window.localStorage.setItem(AUTH_KEY, JSON.stringify(auth)) : window.localStorage.removeItem(AUTH_KEY) } catch { /* ignore */ }
}

const PUBLIC_AUTH_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/google',
  '/auth/verify',
  '/auth/forgot',
  '/auth/reset',
])

let onUnauthorized = null
export function setUnauthorizedHandler(fn) {
  onUnauthorized = typeof fn === 'function' ? fn : null
}

const COMMITMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/

function isRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasExactKeys(value, expected) {
  return isRecord(value)
    && Object.keys(value).length === expected.length
    && expected.every((key) => Object.hasOwn(value, key))
}

function validateIdempotencyKey(value) {
  if (typeof value !== 'string'
    || !IDEMPOTENCY_KEY_PATTERN.test(value)
    || value.startsWith('system:')) {
    throw new TypeError('A valid Idempotency-Key is required')
  }
}

function validateCommitmentId(value) {
  if (typeof value !== 'string' || !COMMITMENT_ID_PATTERN.test(value)) {
    throw new TypeError('A valid commitment ID is required')
  }
}

function validateStagePayload(payload) {
  const keys = ['gateId', 'questId', 'durationHours', 'timeZone']
  if (!hasExactKeys(payload, keys)
    || typeof payload.gateId !== 'string'
    || payload.gateId.length === 0
    || typeof payload.questId !== 'string'
    || payload.questId.length === 0
    || ![24, 48, 72].includes(payload.durationHours)
    || typeof payload.timeZone !== 'string'
    || payload.timeZone.length === 0
    || payload.timeZone.length > 100) {
    throw new TypeError('A valid commitment payload is required')
  }
}

function commitmentOverviewPath(options = {}) {
  if (!isRecord(options) || Object.keys(options).some((key) => !['limit', 'cursor'].includes(key))) {
    throw new TypeError('Commitment overview options must contain only limit and cursor')
  }
  const params = new URLSearchParams()
  if (options.limit !== undefined) {
    if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 50) {
      throw new TypeError('Commitment history limit must be an integer from 1 to 50')
    }
    params.set('limit', String(options.limit))
  }
  if (options.cursor !== undefined) {
    if (typeof options.cursor !== 'string'
      || options.cursor.length === 0
      || options.cursor.length > 512
      || !/^[A-Za-z0-9_-]+$/.test(options.cursor)) {
      throw new TypeError('A valid commitment history cursor is required')
    }
    params.set('cursor', options.cursor)
  }
  const query = params.toString()
  return `/commitments${query ? `?${query}` : ''}`
}

async function request(method, path, body, { headers: extraHeaders = {}, includeResponseMetadata = false } = {}) {
  const auth = getAuth()
  let res
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(auth && { authorization: `Bearer ${auth.token}` }),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    return { ok: false, error: 'offline' }
  }
  const data = await res.json().catch(() => ({}))
  const retryAfter = includeResponseMetadata ? res.headers?.get?.('retry-after') : null
  const metadata = includeResponseMetadata
    ? { status: res.status, ...(retryAfter === null ? {} : { retryAfter }) }
    : {}
  const errCode = typeof data.error === 'string'
    ? data.error
    : data.error?.code || data.errorEnvelope?.code || 'error'
  const requestId = data.error?.requestId || data.errorEnvelope?.requestId || res.headers?.get?.('x-request-id') || null
  if (res.status === 401 && auth?.token && !PUBLIC_AUTH_PATHS.has(path)) {
    onUnauthorized?.()
  }
  return res.ok
    ? { ok: true, ...data, ...metadata, ...(requestId ? { requestId } : {}) }
    : { ...data, ok: false, status: res.status, ...(retryAfter === null ? {} : { retryAfter }), error: errCode, ...(requestId ? { requestId } : {}) }
}

export const api = {
  health: () => request('GET', '/health'),
  auth: (mode, username, password, email) => request('POST', `/auth/${mode}`, { username, password, email }),
  googleAuth: (idToken) => request('POST', '/auth/google', { idToken }),
  me: () => request('GET', '/me'),
  verify: (token) => request('POST', '/auth/verify', { token }),
  verifyOtp: (code) => request('POST', '/auth/verify-otp', { code }),
  resend: () => request('POST', '/auth/resend', {}),
  setEmail: (email) => request('POST', '/auth/email', { email }),
  forgot: (email) => request('POST', '/auth/forgot', { email }),
  reset: (token, password) => request('POST', '/auth/reset', { token, password }),
  logout: () => request('POST', '/auth/logout', {}),
  getSave: () => request('GET', '/save'),
  putSave: (state, baseRevision, force = false) => request('PUT', '/save', { state, baseRevision, force, deviceId: getDeviceId() }),
  getProgressionHealth: ({ ping = false } = {}) => request('GET', ping ? '/progression/health?ping=1' : '/progression/health'),
  getProgressionToday: () => request('GET', '/progression/today'),
  acceptDailyQuest: (payload, idempotencyKey) => {
    validateIdempotencyKey(idempotencyKey)
    return request('POST', '/progression/quests/accept', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    })
  },
  restartDailyQuest: (payload, idempotencyKey) => {
    validateIdempotencyKey(idempotencyKey)
    return request('POST', '/progression/quests/restart', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    })
  },
  completeDailyQuest: (payload, idempotencyKey) => {
    validateIdempotencyKey(idempotencyKey)
    return request('POST', '/progression/quests/complete', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    })
  },
  submitStageSubmission: (payload, idempotencyKey) => request('POST', '/progression/stage-submissions', payload, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }),
  coach: (question, gateId) => request('POST', '/coach', { question, gateId }),
  semanticStatus: () => request('GET', '/semantic/status'),
  semanticAdvisory: (payload) => request('POST', '/semantic-advisory', payload),
  semanticAnalysis: (payload) => request('POST', '/semantic-analysis', payload),
  getCommitmentOverview: (options = {}) => request('GET', commitmentOverviewPath(options), undefined, { includeResponseMetadata: true }),
  acceptCommitment: (payload, idempotencyKey) => {
    validateStagePayload(payload)
    validateIdempotencyKey(idempotencyKey)
    return request('POST', '/commitments', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
      includeResponseMetadata: true,
    })
  },
  extendCommitment: (commitmentId, payload, idempotencyKey) => {
    validateCommitmentId(commitmentId)
    if (!hasExactKeys(payload, ['extensionHours'])
      || !Number.isInteger(payload.extensionHours)
      || payload.extensionHours < 1
      || payload.extensionHours > 24) {
      throw new TypeError('A valid commitment extension payload is required')
    }
    validateIdempotencyKey(idempotencyKey)
    return request('POST', `/commitments/${commitmentId}/extend`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
      includeResponseMetadata: true,
    })
  },
  completeCommitment: (commitmentId, idempotencyKey) => {
    validateCommitmentId(commitmentId)
    validateIdempotencyKey(idempotencyKey)
    return request('POST', `/commitments/${commitmentId}/complete`, {}, {
      headers: { 'Idempotency-Key': idempotencyKey },
      includeResponseMetadata: true,
    })
  },
  abandonCommitment: (commitmentId, idempotencyKey) => {
    validateCommitmentId(commitmentId)
    validateIdempotencyKey(idempotencyKey)
    return request('POST', `/commitments/${commitmentId}/abandon`, {}, {
      headers: { 'Idempotency-Key': idempotencyKey },
      includeResponseMetadata: true,
    })
  },
  recoverCommitment: (missedCommitmentId, payload, idempotencyKey) => {
    validateCommitmentId(missedCommitmentId)
    validateStagePayload(payload)
    validateIdempotencyKey(idempotencyKey)
    return request('POST', `/commitments/${missedCommitmentId}/recover`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
      includeResponseMetadata: true,
    })
  },
  getSettings: () => request('GET', '/settings'),
  updateSettings: (payload) => request('PUT', '/settings', payload),
}

export const settingsApi = {
  getSettings: () => request('GET', '/settings'),
  updateSettings: (payload) => request('PUT', '/settings', payload),
}

export const ERROR_TEXT = {
  offline: 'Backend not reachable. Start it with "npm run server".',
  unauthorized: 'Your session expired. Please sign in again.',
  'invalid-credentials': 'Wrong username or password.',
  'username-taken': 'That username is taken.',
  'bad-username': 'Username must be 3–32 letters, numbers, . _ or -.',
  'weak-password': 'Password must be at least 8 characters.',
  'too-many-attempts': 'Too many attempts. Try again in a few minutes.',
  'bad-email': 'Please enter a valid email address.',
  'email-taken': 'That email is already registered.',
  'email-delivery-failed': 'We could not send the email right now. Please try again shortly.',
  'invalid-code': 'That verification code is incorrect.',
  'resend-cooldown': 'Please wait before requesting another verification email.',
  'invalid-or-expired': 'This link is invalid or has expired. Request a new one.',
  'email-not-verified': 'Verify your email first (check your inbox, or resend from Settings → Account).',
  conflict: 'Another device saved newer progress. Choose which copy to keep.',
  'invalid-state': 'The server rejected this save as invalid.',
}
