import { api, getAuth } from '@/services/api/client'

const STORAGE_PREFIX = 'mythic-levels:commitment-outbox:v1:'
const STORAGE_VERSION = 1
const RATE_LIMIT_FALLBACK_MS = 60_000
const SERVER_RETRY_BASE_MS = 30_000
const SERVER_RETRY_MAX_MS = 30 * 60_000
const USERNAME_PATTERN = /^[a-z0-9_.-]{3,32}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMITMENT_FIELDS = [
  'id',
  'gateId',
  'questId',
  'acceptedAt',
  'deadlineAt',
  'timeZone',
  'status',
  'completedAt',
  'recoveryForId',
  'extensionUsed',
  'createdAt',
  'updatedAt',
]
const COMMON_OPERATION_FIELDS = [
  'operationId',
  'operationIdentity',
  'type',
  'payload',
  'accountScope',
  'idempotencyKey',
  'createdAt',
  'state',
  'attemptCount',
  'lastAttemptAt',
  'retryAfterAt',
  'lastError',
  'serverResult',
]
const drainPromises = new Map()

function isRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function secureUuid() {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID()
  if (typeof cryptoApi?.getRandomValues !== 'function') {
    throw new Error('Secure UUID generation is unavailable')
  }

  const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function normalizeAccountScope(accountIdentity) {
  if (typeof accountIdentity !== 'string') throw new TypeError('An account identity is required')
  const accountScope = accountIdentity.trim().toLowerCase()
  if (!USERNAME_PATTERN.test(accountScope)) throw new TypeError('A valid account username is required')
  return accountScope
}

function validateUuid(value, label) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a UUID`)
  }
}

function validateStagePayload(payload) {
  const keys = ['gateId', 'questId', 'durationHours', 'timeZone']
  if (!isRecord(payload)
    || Object.keys(payload).length !== keys.length
    || keys.some((key) => !Object.hasOwn(payload, key))
    || typeof payload.gateId !== 'string'
    || payload.gateId.length === 0
    || typeof payload.questId !== 'string'
    || payload.questId.length === 0
    || ![24, 48, 72].includes(payload.durationHours)
    || typeof payload.timeZone !== 'string'
    || payload.timeZone.length === 0
    || payload.timeZone.length > 100) {
    throw new TypeError('A valid commitment stage payload is required')
  }
  return {
    gateId: payload.gateId,
    questId: payload.questId,
    durationHours: payload.durationHours,
    timeZone: payload.timeZone,
  }
}

function normalizeOperationSpec(spec) {
  if (!isRecord(spec) || typeof spec.type !== 'string') {
    throw new TypeError('A commitment operation type is required')
  }
  validateUuid(spec.operationIdentity, 'operationIdentity')

  if (spec.type === 'accept' || spec.type === 'recover') {
    const fields = spec.type === 'accept'
      ? ['operationIdentity', 'type', 'payload']
      : ['operationIdentity', 'type', 'missedCommitmentId', 'payload']
    if (Object.keys(spec).length !== fields.length || fields.some((key) => !Object.hasOwn(spec, key))) {
      throw new TypeError(`Invalid ${spec.type} operation fields`)
    }
    return {
      operationIdentity: spec.operationIdentity,
      type: spec.type,
      ...(spec.type === 'recover' ? { missedCommitmentId: validateAndReturnId(spec.missedCommitmentId, 'missedCommitmentId') } : {}),
      payload: validateStagePayload(spec.payload),
    }
  }

  if (spec.type === 'extend') {
    const fields = ['operationIdentity', 'type', 'commitmentId', 'payload']
    if (Object.keys(spec).length !== fields.length || fields.some((key) => !Object.hasOwn(spec, key))) {
      throw new TypeError('Invalid extend operation fields')
    }
    if (!isRecord(spec.payload)
      || Object.keys(spec.payload).length !== 1
      || !Object.hasOwn(spec.payload, 'extensionHours')
      || !Number.isInteger(spec.payload.extensionHours)
      || spec.payload.extensionHours < 1
      || spec.payload.extensionHours > 24) {
      throw new TypeError('A valid commitment extension payload is required')
    }
    return {
      operationIdentity: spec.operationIdentity,
      type: spec.type,
      commitmentId: validateAndReturnId(spec.commitmentId, 'commitmentId'),
      payload: { extensionHours: spec.payload.extensionHours },
    }
  }

  if (spec.type === 'complete' || spec.type === 'abandon') {
    const fields = ['operationIdentity', 'type', 'commitmentId']
    if (Object.keys(spec).length !== fields.length || fields.some((key) => !Object.hasOwn(spec, key))) {
      throw new TypeError(`Invalid ${spec.type} operation fields`)
    }
    return {
      operationIdentity: spec.operationIdentity,
      type: spec.type,
      commitmentId: validateAndReturnId(spec.commitmentId, 'commitmentId'),
      payload: {},
    }
  }

  throw new TypeError(`Unsupported commitment operation: ${spec.type}`)
}

function validateAndReturnId(value, label) {
  validateUuid(value, label)
  return value
}

function sameIntent(operation, normalizedSpec) {
  return operation.type === normalizedSpec.type
    && operation.commitmentId === normalizedSpec.commitmentId
    && operation.missedCommitmentId === normalizedSpec.missedCommitmentId
    && JSON.stringify(operation.payload) === JSON.stringify(normalizedSpec.payload)
}

function storageKey(accountScope) {
  return `${STORAGE_PREFIX}${encodeURIComponent(accountScope)}`
}

function accountAuthStatus(accountScope) {
  const auth = getAuth()
  if (!auth || typeof auth.token !== 'string' || auth.token.length === 0 || typeof auth.username !== 'string') {
    return { ok: false, reason: 'authentication-required' }
  }
  if (auth.username.trim().toLowerCase() !== accountScope) {
    return { ok: false, reason: 'account-mismatch' }
  }
  return { ok: true }
}

function currentTime(clock) {
  const value = clock()
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new TypeError('clock must return a valid Date')
  }
  return value
}

function copySafeCommitment(value) {
  if (!isRecord(value)) return undefined
  const safe = {}
  for (const field of COMMITMENT_FIELDS) {
    if (Object.hasOwn(value, field)) safe[field] = value[field]
  }
  return Object.keys(safe).length ? safe : undefined
}

function safeErrorCode(value) {
  return typeof value === 'string' && /^[a-z0-9-]{1,100}$/.test(value) ? value : 'server-error'
}

function safeRetryAfter(value) {
  return typeof value === 'string' && value.length <= 128 ? value : undefined
}

function safeResponse(result) {
  const response = {
    status: Number.isInteger(result.status) ? result.status : null,
    error: safeErrorCode(result.error),
  }
  const commitment = copySafeCommitment(result.commitment)
  if (commitment) response.commitment = commitment
  const retryAfter = safeRetryAfter(result.retryAfter)
  if (retryAfter !== undefined) response.retryAfter = retryAfter
  return response
}

function safeServerResult(result) {
  if (!Number.isInteger(result.status)) return null
  const safe = { status: result.status }
  const commitment = copySafeCommitment(result.commitment)
  if (commitment) safe.commitment = commitment
  if (result.lateReport === true) safe.lateReport = true
  return safe
}

function isIsoDate(value, allowNull = false) {
  if (allowNull && value === null) return true
  return typeof value === 'string'
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value
}

function validSafeCommitment(value) {
  if (!isRecord(value)) return false
  if (Object.keys(value).some((key) => !COMMITMENT_FIELDS.includes(key))) return false
  return Object.hasOwn(value, 'id')
    && UUID_PATTERN.test(value.id)
    && (value.recoveryForId === undefined || value.recoveryForId === null || UUID_PATTERN.test(value.recoveryForId))
}

function validStoredOperation(operation, accountScope) {
  if (!isRecord(operation)) return false
  const extraFields = operation.type === 'extend' || operation.type === 'complete' || operation.type === 'abandon'
    ? ['commitmentId']
    : operation.type === 'recover'
      ? ['missedCommitmentId']
      : []
  const expectedFields = [...COMMON_OPERATION_FIELDS, ...extraFields]
  if (Object.keys(operation).length !== expectedFields.length
    || expectedFields.some((field) => !Object.hasOwn(operation, field))
    || operation.accountScope !== accountScope
    || !UUID_PATTERN.test(operation.operationId)
    || !UUID_PATTERN.test(operation.operationIdentity)
    || !UUID_PATTERN.test(operation.idempotencyKey)
    || !['accept', 'extend', 'complete', 'abandon', 'recover'].includes(operation.type)
    || !['pending', 'rate-limited', 'auth-required', 'reconciliation-required', 'attention-required', 'settled'].includes(operation.state)
    || !Number.isSafeInteger(operation.attemptCount)
    || operation.attemptCount < 0
    || !isIsoDate(operation.createdAt)
    || !(operation.lastAttemptAt === null || isIsoDate(operation.lastAttemptAt))
    || !(operation.retryAfterAt === null || isIsoDate(operation.retryAfterAt))) {
    return false
  }

  try {
    const spec = {
      operationIdentity: operation.operationIdentity,
      type: operation.type,
      ...(operation.commitmentId ? { commitmentId: operation.commitmentId } : {}),
      ...(operation.missedCommitmentId ? { missedCommitmentId: operation.missedCommitmentId } : {}),
      ...(operation.type === 'complete' || operation.type === 'abandon' ? {} : { payload: operation.payload }),
    }
    const normalized = normalizeOperationSpec(spec)
    if (JSON.stringify(normalized.payload) !== JSON.stringify(operation.payload)) return false
  } catch {
    return false
  }

  if (operation.lastError !== null) {
    if (!isRecord(operation.lastError)
      || typeof operation.lastError.error !== 'string'
      || !/^[a-z0-9-]{1,100}$/.test(operation.lastError.error)
      || !(operation.lastError.status === null || Number.isInteger(operation.lastError.status))
      || (operation.lastError.retryAfter !== undefined
        && (typeof operation.lastError.retryAfter !== 'string' || operation.lastError.retryAfter.length > 128))
      || (operation.lastError.commitment !== undefined && !validSafeCommitment(operation.lastError.commitment))) {
      return false
    }
  }
  if (operation.serverResult !== null) {
    if (!isRecord(operation.serverResult)
      || !Number.isInteger(operation.serverResult.status)
      || (operation.serverResult.commitment !== undefined && !validSafeCommitment(operation.serverResult.commitment))
      || (operation.serverResult.lateReport !== undefined && operation.serverResult.lateReport !== true)) {
      return false
    }
  }
  return true
}

function validStoredOperations(operations, accountScope) {
  const operationIds = new Set()
  const operationIdentities = new Set()
  const idempotencyKeys = new Set()
  for (const operation of operations) {
    if (!validStoredOperation(operation, accountScope)
      || operationIds.has(operation.operationId)
      || operationIdentities.has(operation.operationIdentity)
      || idempotencyKeys.has(operation.idempotencyKey)) {
      return false
    }
    operationIds.add(operation.operationId)
    operationIdentities.add(operation.operationIdentity)
    idempotencyKeys.add(operation.idempotencyKey)
  }
  return true
}

function mapOperationState(operation) {
  if (operation.state === 'settled') return 'settled'
  if (operation.state === 'reconciliation-required') return 'reconciliation-required'
  if (operation.state === 'attention-required') return 'attention-required'
  if (operation.state === 'auth-required') return 'paused'
  if (operation.state === 'rate-limited') return 'paused'
  return 'queued'
}

function retryAfterTime(value, now) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed)
    if (!Number.isSafeInteger(seconds)) return null
    const target = now.getTime() + seconds * 1000
    return Number.isFinite(target) && Math.abs(target) <= 8.64e15 ? new Date(target) : null
  }
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? new Date(parsed) : null
}

function serverFailureDelay(attemptCount) {
  return Math.min(SERVER_RETRY_BASE_MS * (2 ** Math.min(Math.max(attemptCount - 1, 0), 6)), SERVER_RETRY_MAX_MS)
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function resolveStorage(injectedStorage) {
  if (injectedStorage) return injectedStorage
  if (typeof window === 'undefined') throw new Error('Browser storage is unavailable')
  return window.localStorage
}

/**
 * Creates an account-scoped outbox. Enqueue specs require a stable caller UUID as
 * `operationIdentity`; draining is explicit and verifies `/api/me` before delivery.
 */
export function createCommitmentOutbox({
  storage,
  apiClient = api,
  clock = () => new Date(),
  createUuid = secureUuid,
} = {}) {
  const requiredMethods = [
    'me',
    'acceptCommitment',
    'extendCommitment',
    'completeCommitment',
    'abandonCommitment',
    'recoverCommitment',
  ]
  if (!requiredMethods.every((method) => typeof apiClient?.[method] === 'function')) {
    throw new TypeError('A compatible Commitment API client is required')
  }
  if (typeof clock !== 'function' || typeof createUuid !== 'function') {
    throw new TypeError('A valid clock and UUID generator are required')
  }

  const readQueue = (accountScope) => {
    let browserStorage
    let raw
    try {
      browserStorage = resolveStorage(storage)
      if (typeof browserStorage.getItem !== 'function' || typeof browserStorage.setItem !== 'function') {
        return { status: 'storage-error', error: 'storage-unavailable' }
      }
      raw = browserStorage.getItem(storageKey(accountScope))
    } catch {
      return { status: 'storage-error', error: 'storage-unavailable' }
    }
    if (raw === null) return { status: 'ready', operations: [] }

    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { status: 'storage-error', error: 'corrupt-storage' }
    }
    if (!isRecord(parsed)
      || parsed.version !== STORAGE_VERSION
      || parsed.accountScope !== accountScope
      || !Array.isArray(parsed.operations)
      || !validStoredOperations(parsed.operations, accountScope)) {
      return { status: 'storage-error', error: 'corrupt-storage' }
    }
    return { status: 'ready', operations: parsed.operations }
  }

  const writeQueue = (accountScope, operations) => {
    try {
      const browserStorage = resolveStorage(storage)
      browserStorage.setItem(storageKey(accountScope), JSON.stringify({
        version: STORAGE_VERSION,
        accountScope,
        operations,
      }))
      return { ok: true }
    } catch {
      return { ok: false, status: 'storage-error', error: 'storage-unavailable' }
    }
  }

  const updateOperation = (accountScope, operationId, update) => {
    const loaded = readQueue(accountScope)
    if (loaded.status !== 'ready') return loaded
    const index = loaded.operations.findIndex((operation) => operation.operationId === operationId)
    if (index < 0) return { status: 'storage-error', error: 'operation-disappeared' }
    const operations = [...loaded.operations]
    operations[index] = { ...operations[index], ...update }
    const saved = writeQueue(accountScope, operations)
    return saved.ok
      ? { status: 'ready', operation: operations[index] }
      : saved
  }

  const nextUuid = (usedIds) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const value = createUuid()
      validateUuid(value, 'generated ID')
      if (!usedIds.has(value)) return value
    }
    throw new Error('Could not generate a unique commitment operation ID')
  }

  const getCommitmentOutbox = (accountIdentity) => {
    const accountScope = normalizeAccountScope(accountIdentity)
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason }
    const loaded = readQueue(accountScope)
    if (loaded.status !== 'ready') return loaded
    return { status: 'ready', operations: clone(loaded.operations) }
  }

  const getCommitmentOutboxStatus = (accountIdentity) => {
    const accountScope = normalizeAccountScope(accountIdentity)
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason }
    const loaded = readQueue(accountScope)
    if (loaded.status !== 'ready') return loaded
    const counts = {
      pending: 0,
      rateLimited: 0,
      authRequired: 0,
      reconciliationRequired: 0,
      attentionRequired: 0,
      settled: 0,
    }
    for (const operation of loaded.operations) {
      const key = {
        pending: 'pending',
        'rate-limited': 'rateLimited',
        'auth-required': 'authRequired',
        'reconciliation-required': 'reconciliationRequired',
        'attention-required': 'attentionRequired',
        settled: 'settled',
      }[operation.state]
      counts[key] += 1
    }
    return { status: 'ready', accountScope, counts }
  }

  const enqueueCommitmentOperation = (accountIdentity, input) => {
    const accountScope = normalizeAccountScope(accountIdentity)
    const normalizedSpec = normalizeOperationSpec(input)
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason }

    const loaded = readQueue(accountScope)
    if (loaded.status !== 'ready') return loaded
    const existing = loaded.operations.find((operation) => operation.operationIdentity === normalizedSpec.operationIdentity)
    if (existing) {
      if (!sameIntent(existing, normalizedSpec)) {
        return { status: 'identity-conflict', operationId: existing.operationId }
      }
      return {
        status: mapOperationState(existing),
        operation: clone(existing),
        deduplicated: true,
      }
    }

    const usedIds = new Set(loaded.operations.flatMap((operation) => [operation.operationId, operation.idempotencyKey]))
    const operationId = nextUuid(usedIds)
    usedIds.add(operationId)
    const idempotencyKey = nextUuid(usedIds)
    const createdAt = currentTime(clock).toISOString()
    const operation = {
      operationId,
      operationIdentity: normalizedSpec.operationIdentity,
      type: normalizedSpec.type,
      ...(normalizedSpec.commitmentId ? { commitmentId: normalizedSpec.commitmentId } : {}),
      ...(normalizedSpec.missedCommitmentId ? { missedCommitmentId: normalizedSpec.missedCommitmentId } : {}),
      payload: normalizedSpec.payload,
      accountScope,
      idempotencyKey,
      createdAt,
      state: 'pending',
      attemptCount: 0,
      lastAttemptAt: null,
      retryAfterAt: null,
      lastError: null,
      serverResult: null,
    }
    const saved = writeQueue(accountScope, [...loaded.operations, operation])
    return saved.ok
      ? { status: 'queued', operation: clone(operation) }
      : saved
  }

  const clearSettledCommitmentOperations = (accountIdentity) => {
    const accountScope = normalizeAccountScope(accountIdentity)
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason }
    const loaded = readQueue(accountScope)
    if (loaded.status !== 'ready') return loaded
    const operations = loaded.operations.filter((operation) => operation.state !== 'settled')
    const removed = loaded.operations.length - operations.length
    if (!removed) return { status: 'cleared', removed: 0, remaining: loaded.operations.length }
    const saved = writeQueue(accountScope, operations)
    return saved.ok
      ? { status: 'cleared', removed, remaining: operations.length }
      : saved
  }

  const resolveCommitmentOperation = (accountIdentity, operationId, resolution) => {
    const accountScope = normalizeAccountScope(accountIdentity)
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason }
    validateUuid(operationId, 'operationId')
    if (!isRecord(resolution)
      || !['settled', 'attention-required'].includes(resolution.status)) {
      throw new TypeError('A settled or attention-required resolution is required')
    }
    if (resolution.status === 'settled' && !safeServerResult(resolution.serverResult || {})) {
      throw new TypeError('A server result is required to settle a reconciled operation')
    }
    const loaded = readQueue(accountScope)
    if (loaded.status !== 'ready') return loaded
    const operation = loaded.operations.find((item) => item.operationId === operationId)
    if (!operation) return { status: 'not-found', operationId }
    if (operation.state !== 'reconciliation-required') {
      return { status: 'not-reconcilable', operation: clone(operation) }
    }
    const update = resolution.status === 'settled'
      ? { state: 'settled', serverResult: safeServerResult(resolution.serverResult), lastError: null, retryAfterAt: null }
      : { state: 'attention-required', lastError: { status: 409, error: 'reconciliation-rejected' }, retryAfterAt: null }
    const saved = updateOperation(accountScope, operationId, update)
    return saved.status === 'ready'
      ? { status: resolution.status, operation: clone(saved.operation) }
      : saved
  }

  const verifyServerAccount = async (accountScope) => {
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason }
    const identity = await apiClient.me()
    if (!identity?.ok) {
      if (identity?.status === 401) return { status: 'paused', reason: 'authentication-required' }
      if (identity?.status === 403 || identity?.error === 'email-not-verified') {
        return { status: 'paused', reason: 'verification-required' }
      }
      return { status: 'paused', reason: identity?.error || 'identity-check-failed' }
    }
    if (typeof identity.username !== 'string'
      || identity.username.trim().toLowerCase() !== accountScope) {
      return { status: 'paused', reason: 'account-mismatch' }
    }
    if (identity.verified !== true) return { status: 'paused', reason: 'verification-required' }
    return { status: 'ready' }
  }

  const sendOperation = (operation) => {
    if (operation.type === 'accept') return apiClient.acceptCommitment(operation.payload, operation.idempotencyKey)
    if (operation.type === 'extend') return apiClient.extendCommitment(operation.commitmentId, operation.payload, operation.idempotencyKey)
    if (operation.type === 'complete') return apiClient.completeCommitment(operation.commitmentId, operation.idempotencyKey)
    if (operation.type === 'abandon') return apiClient.abandonCommitment(operation.commitmentId, operation.idempotencyKey)
    return apiClient.recoverCommitment(operation.missedCommitmentId, operation.payload, operation.idempotencyKey)
  }

  const runDrain = async (accountScope) => {
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason }
    let loaded = readQueue(accountScope)
    if (loaded.status !== 'ready') return loaded
    const operationIds = loaded.operations
      .filter((operation) => operation.state !== 'settled')
      .map((operation) => operation.operationId)
    if (!operationIds.length) return { status: 'idle', settled: [], remaining: 0 }

    const accountStatus = await verifyServerAccount(accountScope)
    if (accountStatus.status !== 'ready') return accountStatus

    const settled = []
    for (const operationId of operationIds) {
      loaded = readQueue(accountScope)
      if (loaded.status !== 'ready') return { ...loaded, settled }
      let operation = loaded.operations.find((item) => item.operationId === operationId)
      if (!operation || operation.state === 'settled') continue
      if (operation.state === 'reconciliation-required') {
        return { status: 'reconciliation-required', operation: clone(operation), settled }
      }
      if (operation.state === 'attention-required') {
        return { status: 'attention-required', operation: clone(operation), settled }
      }

      const authStatus = accountAuthStatus(accountScope)
      if (!authStatus.ok) return { status: 'paused', reason: authStatus.reason, settled }

      const now = currentTime(clock)
      if (operation.retryAfterAt) {
        const retryAt = Date.parse(operation.retryAfterAt)
        if (!Number.isFinite(retryAt)) {
          return { status: 'paused', reason: 'retry-time-invalid', operation: clone(operation), settled }
        }
        if (now.getTime() < retryAt) {
          return { status: 'paused', reason: 'retry-after-active', retryAfterAt: operation.retryAfterAt, operation: clone(operation), settled }
        }
        operation = { ...operation, state: 'pending', retryAfterAt: null }
      } else if (operation.state === 'rate-limited') {
        return { status: 'paused', reason: 'retry-after-unavailable', operation: clone(operation), settled }
      } else if (operation.state === 'auth-required') {
        operation = { ...operation, state: 'pending', lastError: null }
      }

      const attempt = {
        state: 'pending',
        attemptCount: operation.attemptCount + 1,
        lastAttemptAt: now.toISOString(),
        retryAfterAt: null,
      }
      const beforeSend = updateOperation(accountScope, operationId, attempt)
      if (beforeSend.status !== 'ready') return { ...beforeSend, settled }
      const currentAuthStatus = accountAuthStatus(accountScope)
      if (!currentAuthStatus.ok) return { status: 'paused', reason: currentAuthStatus.reason, settled }

      let result
      try {
        result = await sendOperation(beforeSend.operation)
      } catch {
        const delayAt = new Date(now.getTime() + 5_000).toISOString()
        const failure = updateOperation(accountScope, operationId, {
          state: 'pending',
          retryAfterAt: delayAt,
          lastError: { status: null, error: 'client-request-failed' },
        })
        if (failure.status !== 'ready') return { ...failure, settled }
        return { status: 'paused', reason: 'transient-failure', retryAfterAt: delayAt, operation: clone(failure.operation), settled }
      }

      if (result?.ok === true) {
        const serverResult = safeServerResult(result)
        if (!serverResult) {
          const failure = updateOperation(accountScope, operationId, {
            state: 'pending',
            lastError: { status: Number.isInteger(result.status) ? result.status : null, error: 'invalid-success-response' },
          })
          if (failure.status !== 'ready') return { ...failure, settled }
          return { status: 'paused', reason: 'invalid-success-response', operation: clone(failure.operation), settled }
        }
        const saved = updateOperation(accountScope, operationId, {
          state: 'settled',
          retryAfterAt: null,
          lastError: null,
          serverResult,
        })
        if (saved.status !== 'ready') return { ...saved, settled }
        settled.push(clone(saved.operation))
        continue
      }

      const failure = safeResponse(result || {})
      const failureState = failure.status === 401 || failure.status === 403
        ? 'auth-required'
        : failure.status === 409
          ? 'reconciliation-required'
          : failure.status === 429
            ? 'rate-limited'
            : Number.isInteger(failure.status) && failure.status >= 400 && failure.status < 500
              ? 'attention-required'
              : 'pending'
      let retryAfterAt = null
      if (failureState === 'rate-limited') {
        const retryAt = retryAfterTime(failure.retryAfter, now)
          || new Date(now.getTime() + RATE_LIMIT_FALLBACK_MS)
        retryAfterAt = retryAt.toISOString()
      } else if (failure.status >= 500) {
        retryAfterAt = new Date(now.getTime() + serverFailureDelay(beforeSend.operation.attemptCount)).toISOString()
      }
      const lastError = {
        status: failure.status,
        error: failure.error,
        ...(failure.retryAfter !== undefined ? { retryAfter: failure.retryAfter } : {}),
        ...(failure.commitment ? { commitment: failure.commitment } : {}),
      }
      const saved = updateOperation(accountScope, operationId, {
        state: failureState,
        retryAfterAt,
        lastError,
      })
      if (saved.status !== 'ready') return { ...saved, settled }
      if (failureState === 'reconciliation-required') {
        return { status: 'reconciliation-required', operation: clone(saved.operation), settled }
      }
      if (failureState === 'attention-required') {
        return { status: 'attention-required', operation: clone(saved.operation), settled }
      }
      if (failureState === 'auth-required') {
        return { status: 'paused', reason: failure.error, operation: clone(saved.operation), settled }
      }
      if (failureState === 'rate-limited') {
        return { status: 'paused', reason: 'rate-limited', retryAfterAt, operation: clone(saved.operation), settled }
      }
      return {
        status: 'paused',
        reason: failure.status >= 500 ? 'server-failure' : failure.error,
        ...(retryAfterAt ? { retryAfterAt } : {}),
        operation: clone(saved.operation),
        settled,
      }
    }

    const remaining = readQueue(accountScope)
    if (remaining.status !== 'ready') return { ...remaining, settled }
    return settled.length
      ? { status: 'settled', settled, remaining: remaining.operations.filter((operation) => operation.state !== 'settled').length }
      : { status: 'idle', settled: [], remaining: 0 }
  }

  const drainCommitmentOutbox = (accountIdentity) => {
    const accountScope = normalizeAccountScope(accountIdentity)
    const authStatus = accountAuthStatus(accountScope)
    if (!authStatus.ok) return Promise.resolve({ status: 'paused', reason: authStatus.reason })
    const key = storageKey(accountScope)
    const inFlight = drainPromises.get(key)
    if (inFlight) return inFlight

    const promise = runDrain(accountScope)
    const guarded = promise.finally(() => {
      if (drainPromises.get(key) === guarded) drainPromises.delete(key)
    })
    drainPromises.set(key, guarded)
    return guarded
  }

  return {
    enqueueCommitmentOperation,
    drainCommitmentOutbox,
    getCommitmentOutbox,
    getCommitmentOutboxStatus,
    clearSettledCommitmentOperations,
    resolveCommitmentOperation,
  }
}
