import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAuth } from '@/services/api/client'
import { createCommitmentOutbox } from '@/services/commitments/outbox'

const ACCOUNT = 'alice'
const COMMITMENT_ID = '123e4567-e89b-12d3-a456-426614174000'
const MISSED_ID = '123e4567-e89b-12d3-a456-426614174001'
const INITIAL_TIME = Date.UTC(2026, 10, 18, 12, 0, 0)

function uuid(number) {
  return `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
}

function operationSpec(type, operationIdentity = uuid(100)) {
  if (type === 'accept') {
    return {
      operationIdentity,
      type,
      payload: { gateId: 'beast-01', questId: 'beast-01-day-1', durationHours: 24, timeZone: 'UTC' },
    }
  }
  if (type === 'extend') {
    return { operationIdentity, type, commitmentId: COMMITMENT_ID, payload: { extensionHours: 6 } }
  }
  if (type === 'complete' || type === 'abandon') {
    return { operationIdentity, type, commitmentId: COMMITMENT_ID }
  }
  if (type === 'recover') {
    return {
      operationIdentity,
      type,
      missedCommitmentId: MISSED_ID,
      payload: { gateId: 'beast-01', questId: 'beast-01-day-1', durationHours: 48, timeZone: 'UTC' },
    }
  }
  return { operationIdentity, type, payload: {} }
}

function makeStorage() {
  const values = new Map()
  return {
    values,
    getItem: vi.fn((key) => values.get(key) ?? null),
    setItem: vi.fn((key, value) => values.set(key, value)),
    removeItem: vi.fn((key) => values.delete(key)),
  }
}

function makeApiClient() {
  const success = {
    ok: true,
    status: 200,
    commitment: { id: COMMITMENT_ID, gateId: 'beast-01', questId: 'beast-01-day-1', status: 'ACTIVE' },
  }
  return {
    me: vi.fn().mockResolvedValue({ ok: true, username: ACCOUNT, verified: true }),
    acceptCommitment: vi.fn().mockResolvedValue({ ...success, status: 201 }),
    extendCommitment: vi.fn().mockResolvedValue(success),
    completeCommitment: vi.fn().mockResolvedValue(success),
    abandonCommitment: vi.fn().mockResolvedValue(success),
    recoverCommitment: vi.fn().mockResolvedValue({ ...success, status: 201 }),
  }
}

function makeFixture(options = {}) {
  const storage = options.storage || makeStorage()
  const apiClient = options.apiClient || makeApiClient()
  let time = new Date(options.now ?? INITIAL_TIME)
  let nextId = 1
  const outbox = createCommitmentOutbox({
    storage,
    apiClient,
    clock: () => new Date(time),
    createUuid: options.createUuid || (() => uuid(nextId++)),
  })
  return {
    storage,
    apiClient,
    outbox,
    setTime: (value) => { time = new Date(value) },
  }
}

beforeEach(() => {
  window.localStorage.clear()
  setAuth({ token: 'alice-secret-token', username: ACCOUNT })
})

afterEach(() => {
  window.localStorage.clear()
})

describe('persistent commitment outbox', () => {
  it.each(['accept', 'extend', 'complete', 'abandon', 'recover'])('delivers the %s operation through its API adapter method', async (type) => {
    const { outbox, apiClient } = makeFixture()
    const queued = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec(type))
    expect(queued.status).toBe('queued')
    expect(queued.operation).toMatchObject({
      type,
      accountScope: ACCOUNT,
      state: 'pending',
      attemptCount: 0,
    })
    expect(queued.operation.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/i)
    expect(queued.operation.operationId).toMatch(/^[0-9a-f-]{36}$/i)

    const drained = await outbox.drainCommitmentOutbox(ACCOUNT)

    expect(drained.status).toBe('settled')
    expect(drained.settled).toHaveLength(1)
    const operation = drained.settled[0]
    if (type === 'accept') {
      expect(apiClient.acceptCommitment).toHaveBeenCalledWith(operation.payload, operation.idempotencyKey)
    } else if (type === 'extend') {
      expect(apiClient.extendCommitment).toHaveBeenCalledWith(COMMITMENT_ID, operation.payload, operation.idempotencyKey)
    } else if (type === 'complete') {
      expect(apiClient.completeCommitment).toHaveBeenCalledWith(COMMITMENT_ID, operation.idempotencyKey)
    } else if (type === 'abandon') {
      expect(apiClient.abandonCommitment).toHaveBeenCalledWith(COMMITMENT_ID, operation.idempotencyKey)
    } else {
      expect(apiClient.recoverCommitment).toHaveBeenCalledWith(MISSED_ID, operation.payload, operation.idempotencyKey)
    }
    expect(operation.serverResult).toMatchObject({ status: type === 'accept' || type === 'recover' ? 201 : 200 })
  })

  it('uses the runtime secure UUID source when no test generator is injected', () => {
    const outbox = createCommitmentOutbox({
      storage: makeStorage(),
      apiClient: makeApiClient(),
      clock: () => new Date(INITIAL_TIME),
    })

    const queued = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))

    expect(queued.operation.operationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    expect(queued.operation.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    expect(queued.operation.operationId).not.toBe(queued.operation.idempotencyKey)
  })

  it('persists the pending operation and attempt metadata before invoking the API', async () => {
    const { outbox, apiClient, storage } = makeFixture()
    let queuedOperation
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))
    queuedOperation = outbox.getCommitmentOutbox(ACCOUNT).operations[0]
    apiClient.acceptCommitment.mockImplementation(async (payload, idempotencyKey) => {
      const saved = JSON.parse(storage.values.get('mythic-levels:commitment-outbox:v1:alice'))
      expect(saved.operations[0]).toMatchObject({
        operationId: queuedOperation.operationId,
        idempotencyKey,
        payload,
        state: 'pending',
        attemptCount: 1,
      })
      return { ok: true, status: 201, commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } }
    })

    await outbox.drainCommitmentOutbox(ACCOUNT)

    expect(apiClient.acceptCommitment).toHaveBeenCalledOnce()
  })

  it('restores a pending operation after reload and retries the same key and payload', async () => {
    const { outbox, storage, apiClient } = makeFixture()
    apiClient.acceptCommitment
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce({ ok: true, status: 201, commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } })
    const queued = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))
    const firstDrain = await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(firstDrain.status).toBe('paused')
    expect(firstDrain.operation.state).toBe('pending')

    const restored = createCommitmentOutbox({
      storage,
      apiClient,
      clock: () => new Date(INITIAL_TIME),
      createUuid: () => uuid(900),
    })
    await restored.drainCommitmentOutbox(ACCOUNT)

    expect(apiClient.acceptCommitment).toHaveBeenCalledTimes(2)
    expect(apiClient.acceptCommitment.mock.calls[0]).toEqual(apiClient.acceptCommitment.mock.calls[1])
    expect(apiClient.acceptCommitment.mock.calls[0]).toEqual([
      queued.operation.payload,
      queued.operation.idempotencyKey,
    ])
    expect(restored.getCommitmentOutbox(ACCOUNT).operations[0].state).toBe('settled')
  })

  it('deduplicates a repeated logical intent and rejects identity reuse with a changed request', () => {
    const { outbox } = makeFixture()
    const first = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('extend'))
    const duplicate = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('extend'))
    const changed = outbox.enqueueCommitmentOperation(ACCOUNT, {
      ...operationSpec('extend'),
      payload: { extensionHours: 12 },
    })

    expect(duplicate.status).toBe('queued')
    expect(duplicate.deduplicated).toBe(true)
    expect(duplicate.operation.operationId).toBe(first.operation.operationId)
    expect(duplicate.operation.idempotencyKey).toBe(first.operation.idempotencyKey)
    expect(changed).toEqual({ status: 'identity-conflict', operationId: first.operation.operationId })
    expect(outbox.getCommitmentOutbox(ACCOUNT).operations).toHaveLength(1)
  })

  it('keeps account queues separate and never replays under a switched account', async () => {
    const { outbox, apiClient, storage } = makeFixture()
    outbox.enqueueCommitmentOperation('alice', operationSpec('accept'))
    const aliceStorageSnapshot = [...storage.values.entries()]
    const writesBeforeMismatch = storage.setItem.mock.calls.length

    setAuth({ token: 'bob-secret-token', username: 'bob' })
    expect(outbox.getCommitmentOutbox('bob')).toMatchObject({ status: 'ready', operations: [] })
    expect(outbox.getCommitmentOutbox('alice')).toMatchObject({ status: 'paused', reason: 'account-mismatch' })
    expect(outbox.getCommitmentOutboxStatus('alice')).toMatchObject({ status: 'paused', reason: 'account-mismatch' })
    expect(outbox.clearSettledCommitmentOperations('alice')).toMatchObject({ status: 'paused', reason: 'account-mismatch' })
    expect(outbox.resolveCommitmentOperation('alice', uuid(1), { status: 'attention-required' }))
      .toMatchObject({ status: 'paused', reason: 'account-mismatch' })
    expect(await outbox.drainCommitmentOutbox('alice')).toMatchObject({ status: 'paused', reason: 'account-mismatch' })
    expect(apiClient.acceptCommitment).not.toHaveBeenCalled()
    expect(apiClient.me).not.toHaveBeenCalled()
    expect(storage.setItem).toHaveBeenCalledTimes(writesBeforeMismatch)
    expect([...storage.values.entries()]).toEqual(aliceStorageSnapshot)

    outbox.enqueueCommitmentOperation('bob', operationSpec('accept', uuid(101)))
    expect(outbox.getCommitmentOutbox('bob').operations).toHaveLength(1)
    const aliceQueueEntry = aliceStorageSnapshot[0]
    apiClient.me.mockResolvedValue({ ok: true, username: 'bob', verified: true })
    await outbox.drainCommitmentOutbox('bob')
    expect(apiClient.acceptCommitment).toHaveBeenCalledOnce()
    expect(storage.values.get(aliceQueueEntry[0])).toBe(aliceQueueEntry[1])

    setAuth({ token: 'alice-secret-token', username: 'alice' })
    apiClient.me.mockResolvedValue({ ok: true, username: 'alice', verified: true })
    expect(outbox.getCommitmentOutbox('alice').operations).toHaveLength(1)
    await outbox.drainCommitmentOutbox('alice')
    expect(apiClient.acceptCommitment).toHaveBeenCalledTimes(2)
  })

  it('checks the server-authenticated account and verification state before delivery', async () => {
    const { outbox, apiClient } = makeFixture()
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))
    apiClient.me.mockResolvedValueOnce({ ok: true, username: 'bob', verified: true })

    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'paused',
      reason: 'account-mismatch',
    })
    expect(apiClient.acceptCommitment).not.toHaveBeenCalled()

    apiClient.me.mockResolvedValueOnce({ ok: true, username: ACCOUNT, verified: false })
    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'paused',
      reason: 'verification-required',
    })
    expect(apiClient.acceptCommitment).not.toHaveBeenCalled()
  })

  it('delivers queued operations sequentially in insertion order', async () => {
    const { outbox, apiClient } = makeFixture()
    const first = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept', uuid(110))).operation
    const second = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('extend', uuid(111))).operation
    const delivered = []
    apiClient.acceptCommitment.mockImplementation(async (...args) => {
      delivered.push(['accept', ...args])
      return { ok: true, status: 201, commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } }
    })
    apiClient.extendCommitment.mockImplementation(async (...args) => {
      delivered.push(['extend', ...args])
      return { ok: true, status: 200, commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } }
    })

    const result = await outbox.drainCommitmentOutbox(ACCOUNT)

    expect(result.status).toBe('settled')
    expect(delivered).toEqual([
      ['accept', first.payload, first.idempotencyKey],
      ['extend', COMMITMENT_ID, second.payload, second.idempotencyKey],
    ])
  })

  it('shares an in-flight drain promise so concurrent calls do not duplicate a request', async () => {
    const { outbox, apiClient } = makeFixture()
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('complete'))
    let markStarted
    let finishRequest
    const started = new Promise((resolve) => { markStarted = resolve })
    apiClient.completeCommitment.mockImplementation(() => {
      markStarted()
      return new Promise((resolve) => { finishRequest = resolve })
    })

    const firstDrain = outbox.drainCommitmentOutbox(ACCOUNT)
    await started
    const secondDrain = outbox.drainCommitmentOutbox(ACCOUNT)
    expect(apiClient.completeCommitment).toHaveBeenCalledOnce()
    finishRequest({ ok: true, status: 200, commitment: { id: COMMITMENT_ID, status: 'COMPLETED_ON_TIME' } })
    const [firstResult, secondResult] = await Promise.all([firstDrain, secondDrain])

    expect(firstResult.status).toBe('settled')
    expect(secondResult).toEqual(firstResult)
    expect(apiClient.completeCommitment).toHaveBeenCalledOnce()
  })

  it('keeps a network-failed request pending and retries with the original key', async () => {
    const { outbox, apiClient } = makeFixture()
    apiClient.completeCommitment
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce({ ok: true, status: 200, commitment: { id: COMMITMENT_ID, status: 'COMPLETED_ON_TIME' } })
    const queued = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('complete'))

    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'paused',
      reason: 'offline',
      operation: { state: 'pending' },
    })
    await outbox.drainCommitmentOutbox(ACCOUNT)

    expect(apiClient.completeCommitment).toHaveBeenCalledTimes(2)
    expect(apiClient.completeCommitment.mock.calls[0]).toEqual(apiClient.completeCommitment.mock.calls[1])
    expect(apiClient.completeCommitment.mock.calls[0]).toEqual([
      COMMITMENT_ID,
      queued.operation.idempotencyKey,
    ])
  })

  it('honors seconds Retry-After and retries only after the indicated time', async () => {
    const { outbox, apiClient, setTime } = makeFixture()
    apiClient.extendCommitment
      .mockResolvedValueOnce({ ok: false, status: 429, error: 'rate-limited', retryAfter: '5' })
      .mockResolvedValueOnce({ ok: true, status: 200, commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } })
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('extend'))

    const rateLimited = await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(rateLimited).toMatchObject({
      status: 'paused',
      reason: 'rate-limited',
      retryAfterAt: new Date(INITIAL_TIME + 5_000).toISOString(),
    })
    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(apiClient.extendCommitment).toHaveBeenCalledOnce()

    setTime(INITIAL_TIME + 5_000)
    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(apiClient.extendCommitment).toHaveBeenCalledTimes(2)
  })

  it('parses HTTP-date Retry-After values and conservatively delays missing or invalid values', async () => {
    const { outbox, apiClient } = makeFixture()
    apiClient.abandonCommitment.mockResolvedValueOnce({
      ok: false,
      status: 429,
      error: 'rate-limited',
      retryAfter: new Date(INITIAL_TIME + 90_000).toUTCString(),
    })
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('abandon'))

    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(outbox.getCommitmentOutbox(ACCOUNT).operations[0].retryAfterAt)
      .toBe(new Date(INITIAL_TIME + 90_000).toISOString())

    const second = makeFixture({ now: INITIAL_TIME })
    second.apiClient.abandonCommitment.mockResolvedValueOnce({
      ok: false,
      status: 429,
      error: 'rate-limited',
      retryAfter: 'not-a-delay',
    })
    second.outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('abandon', uuid(112)))
    await second.outbox.drainCommitmentOutbox(ACCOUNT)
    expect(second.outbox.getCommitmentOutbox(ACCOUNT).operations[0].retryAfterAt)
      .toBe(new Date(INITIAL_TIME + 60_000).toISOString())
    await second.outbox.drainCommitmentOutbox(ACCOUNT)
    expect(second.apiClient.abandonCommitment).toHaveBeenCalledOnce()
  })

  it.each([
    [401, 'unauthorized'],
    [403, 'email-not-verified'],
  ])('pauses delivery on HTTP %i until authentication or verification is restored', async (status, error) => {
    const { outbox, apiClient } = makeFixture()
    apiClient.acceptCommitment.mockResolvedValueOnce({ ok: false, status, error })
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))

    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'paused',
      reason: error,
      operation: { state: 'auth-required' },
    })
    apiClient.me.mockResolvedValueOnce({
      ok: false,
      status: 401,
      error: 'unauthorized',
    })
    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'paused',
      reason: 'authentication-required',
    })
    expect(apiClient.acceptCommitment).toHaveBeenCalledOnce()
  })

  it('marks 409 for reconciliation and never resends it until explicitly resolved', async () => {
    const { outbox, apiClient } = makeFixture()
    apiClient.acceptCommitment.mockResolvedValue({
      ok: false,
      status: 409,
      error: 'active-commitment-exists',
      commitment: { id: COMMITMENT_ID, userId: 7, status: 'ACTIVE', metadata: { secret: true } },
    })
    const queued = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))

    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'reconciliation-required',
      operation: {
        state: 'reconciliation-required',
        lastError: { status: 409, error: 'active-commitment-exists', commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } },
      },
    })
    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(apiClient.acceptCommitment).toHaveBeenCalledOnce()

    const resolved = outbox.resolveCommitmentOperation(ACCOUNT, queued.operation.operationId, {
      status: 'settled',
      serverResult: { status: 200, commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } },
    })
    expect(resolved.status).toBe('settled')
    expect(outbox.getCommitmentOutbox(ACCOUNT).operations[0].state).toBe('settled')
  })

  it.each([
    [400, 'invalid-request'],
    [404, 'commitment-not-found'],
    [413, 'too-large'],
    [415, 'unsupported-content-type'],
  ])('marks HTTP %i as requiring user attention', async (status, error) => {
    const { outbox, apiClient } = makeFixture()
    apiClient.extendCommitment.mockResolvedValueOnce({ ok: false, status, error })
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('extend'))

    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'attention-required',
      operation: { state: 'attention-required', lastError: { status, error } },
    })
    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(apiClient.extendCommitment).toHaveBeenCalledOnce()
  })

  it('backs off after HTTP 500 and later retries with the same operation and key', async () => {
    const { outbox, apiClient, setTime } = makeFixture()
    apiClient.recoverCommitment
      .mockResolvedValueOnce({ ok: false, status: 500, error: 'server-error' })
      .mockResolvedValueOnce({ ok: true, status: 201, commitment: { id: COMMITMENT_ID, status: 'ACTIVE' } })
    const queued = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('recover'))

    await expect(outbox.drainCommitmentOutbox(ACCOUNT)).resolves.toMatchObject({
      status: 'paused',
      reason: 'server-failure',
      retryAfterAt: new Date(INITIAL_TIME + 30_000).toISOString(),
      operation: { state: 'pending' },
    })
    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(apiClient.recoverCommitment).toHaveBeenCalledOnce()

    setTime(INITIAL_TIME + 30_000)
    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(apiClient.recoverCommitment).toHaveBeenCalledTimes(2)
    expect(apiClient.recoverCommitment.mock.calls[0]).toEqual(apiClient.recoverCommitment.mock.calls[1])
    expect(apiClient.recoverCommitment.mock.calls[0]).toEqual([
      MISSED_ID,
      queued.operation.payload,
      queued.operation.idempotencyKey,
    ])
  })

  it('records a sanitized successful server result and retains it until explicit cleanup', async () => {
    const { outbox, apiClient } = makeFixture()
    apiClient.completeCommitment.mockResolvedValueOnce({
      ok: true,
      status: 200,
      commitment: {
        id: COMMITMENT_ID,
        status: 'COMPLETED_ON_TIME',
        userId: 9,
        idempotencyKey: 'secret-key',
        metadata: { reflection: 'private text' },
      },
    })
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('complete'))

    await outbox.drainCommitmentOutbox(ACCOUNT)
    const savedOperation = outbox.getCommitmentOutbox(ACCOUNT).operations[0]

    expect(savedOperation.state).toBe('settled')
    expect(savedOperation.serverResult).toEqual({
      status: 200,
      commitment: { id: COMMITMENT_ID, status: 'COMPLETED_ON_TIME' },
    })
    expect(outbox.getCommitmentOutboxStatus(ACCOUNT)).toMatchObject({
      status: 'ready',
      counts: { settled: 1, pending: 0 },
    })
    expect(outbox.clearSettledCommitmentOperations(ACCOUNT)).toMatchObject({
      status: 'cleared',
      removed: 1,
      remaining: 0,
    })
  })

  it('does not remove unresolved operations when clearing settled records', async () => {
    const { outbox, apiClient } = makeFixture()
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept', uuid(120)))
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('extend', uuid(121)))
    apiClient.acceptCommitment.mockResolvedValueOnce({
      ok: true,
      status: 201,
      commitment: { id: COMMITMENT_ID, status: 'ACTIVE' },
    })
    apiClient.extendCommitment.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: 'commitment-not-active',
    })

    await outbox.drainCommitmentOutbox(ACCOUNT)
    expect(outbox.clearSettledCommitmentOperations(ACCOUNT)).toMatchObject({
      status: 'cleared',
      removed: 1,
      remaining: 1,
    })
    expect(outbox.getCommitmentOutbox(ACCOUNT).operations[0]).toMatchObject({
      type: 'extend',
      state: 'reconciliation-required',
    })
  })

  it('preserves malformed storage and reports a storage error instead of overwriting it', () => {
    const storage = makeStorage()
    const key = 'mythic-levels:commitment-outbox:v1:alice'
    storage.values.set(key, '{bad-json')
    const { outbox } = makeFixture({ storage })

    expect(outbox.getCommitmentOutbox(ACCOUNT)).toEqual({ status: 'storage-error', error: 'corrupt-storage' })
    expect(outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))).toEqual({
      status: 'storage-error',
      error: 'corrupt-storage',
    })
    expect(storage.values.get(key)).toBe('{bad-json')
  })

  it('surfaces unavailable storage without treating it as an empty queue', () => {
    const storage = makeStorage()
    storage.getItem.mockImplementation(() => { throw new Error('storage disabled') })
    const { outbox } = makeFixture({ storage })

    expect(outbox.getCommitmentOutbox(ACCOUNT)).toEqual({
      status: 'storage-error',
      error: 'storage-unavailable',
    })
    expect(outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))).toEqual({
      status: 'storage-error',
      error: 'storage-unavailable',
    })
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('does not submit when storage is unavailable or a pre-send write fails', async () => {
    const storage = makeStorage()
    const { outbox, apiClient } = makeFixture({ storage })
    const queued = outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))
    storage.setItem.mockImplementation(() => { throw new Error('quota exceeded') })

    expect(await outbox.drainCommitmentOutbox(ACCOUNT)).toMatchObject({
      status: 'storage-error',
      error: 'storage-unavailable',
    })
    expect(queued.status).toBe('queued')
    expect(apiClient.acceptCommitment).not.toHaveBeenCalled()
  })

  it('stores no credentials, evidence, reflections, or player-save data', () => {
    const { outbox, storage } = makeFixture()
    outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('accept'))
    const raw = storage.values.get('mythic-levels:commitment-outbox:v1:alice')

    expect(raw).not.toContain('alice-secret-token')
    expect(raw).not.toContain('password')
    expect(raw).not.toContain('reflection')
    expect(raw).not.toContain('evidence')
    expect(raw).not.toContain('player')
    expect(raw).not.toContain('xp')
  })

  it('rejects unsupported operations, malformed payloads, and non-UUID operation identities', () => {
    const { outbox, storage } = makeFixture()

    expect(() => outbox.enqueueCommitmentOperation(ACCOUNT, operationSpec('ritual'))).toThrow(TypeError)
    expect(() => outbox.enqueueCommitmentOperation(ACCOUNT, {
      ...operationSpec('accept'),
      payload: { ...operationSpec('accept').payload, reflection: 'private evidence' },
    })).toThrow(TypeError)
    expect(() => outbox.enqueueCommitmentOperation(ACCOUNT, {
      ...operationSpec('complete'),
      operationIdentity: 'not-a-uuid',
    })).toThrow(TypeError)
    expect(storage.values.size).toBe(0)
  })

  it('requires an authenticated account identity to enqueue and never stores account credentials', () => {
    const { outbox, storage } = makeFixture()
    setAuth({ token: 'bob-secret-token', username: 'bob' })

    expect(outbox.enqueueCommitmentOperation('alice', operationSpec('accept'))).toMatchObject({
      status: 'paused',
      reason: 'account-mismatch',
    })
    expect(storage.values.size).toBe(0)
  })
})
