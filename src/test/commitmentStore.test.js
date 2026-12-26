import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialState } from '@/services/progression/engine'
import { STORAGE_KEY } from '@/config/constants'

const mocks = vi.hoisted(() => {
  const state = { auth: null }
  const api = {
    auth: vi.fn(),
    logout: vi.fn(),
    me: vi.fn(),
    getCommitmentOverview: vi.fn(),
    putSave: vi.fn(),
  }
  const outbox = {
    enqueueCommitmentOperation: vi.fn(),
    drainCommitmentOutbox: vi.fn(),
    getCommitmentOutbox: vi.fn(),
    getCommitmentOutboxStatus: vi.fn(),
    clearSettledCommitmentOperations: vi.fn(),
    resolveCommitmentOperation: vi.fn(),
  }
  return {
    state,
    api,
    outbox,
    getAuth: vi.fn(() => state.auth),
    setAuth: vi.fn((auth) => { state.auth = auth }),
    createCommitmentOutbox: vi.fn(() => outbox),
  }
})

vi.mock('@/services/api/client', () => ({
  api: mocks.api,
  getAuth: mocks.getAuth,
  setAuth: mocks.setAuth,
  setUnauthorizedHandler: vi.fn(),
}))

vi.mock('@/services/commitments/outbox', () => ({
  createCommitmentOutbox: mocks.createCommitmentOutbox,
}))

import { useGameStore } from '@/store/useGameStore'

const aliceAuth = { token: 'alice-secret', username: 'Alice', syncReady: true }
const overview = { active: null, history: [], nextCursor: null }
const stagePayload = {
  gateId: 'beast-01',
  questId: 'beast-01-day-1',
  durationHours: 24,
  timeZone: 'America/New_York',
}

function authenticate(auth = aliceAuth) {
  mocks.setAuth(auth)
  useGameStore.setState({ auth })
}

beforeEach(() => {
  window.localStorage.clear()
  mocks.state.auth = null
  for (const method of Object.values(mocks.api)) method.mockReset()
  for (const method of Object.values(mocks.outbox)) method.mockReset()
  mocks.setAuth.mockClear()
  mocks.setAuth.mockImplementation((auth) => { mocks.state.auth = auth })

  mocks.api.me.mockResolvedValue({ ok: true, username: 'alice', verified: true })
  mocks.api.getCommitmentOverview.mockResolvedValue({ ...overview, ok: true, status: 200 })
  mocks.api.auth.mockResolvedValue({ ok: true, token: 'bob-secret', username: 'Bob' })
  mocks.api.logout.mockResolvedValue({ ok: true })
  mocks.api.putSave.mockResolvedValue({ ok: true, revision: 1 })

  mocks.outbox.enqueueCommitmentOperation.mockReturnValue({ status: 'queued' })
  mocks.outbox.drainCommitmentOutbox.mockResolvedValue({ status: 'idle', settled: [], remaining: 0 })
  mocks.outbox.getCommitmentOutbox.mockReturnValue({ status: 'ready', operations: [] })
  mocks.outbox.getCommitmentOutboxStatus.mockReturnValue({ status: 'ready' })

  useGameStore.setState({
    game: null,
    status: 'new',
    lastResult: null,
    auth: null,
    sync: { status: 'idle', at: null, error: null },
    saveSyncPending: false,
    commitmentOverview: null,
    commitmentQueue: [],
    commitmentSyncStatus: 'idle',
    commitmentError: null,
    commitmentLastSyncedAt: null,
    commitmentAccount: null,
  })
})

describe('commitment Zustand integration', () => {
  it('keeps commitment state at the store root and outside player-save serialization', async () => {
    authenticate()
    const game = createInitialState({ name: 'Commitment store test' })
    useGameStore.setState({
      game,
      commitmentOverview: overview,
      commitmentQueue: [{ operationId: 'local-operation' }],
      commitmentAccount: 'alice',
    })

    expect(useGameStore.getState().commitmentOverview).toEqual(overview)
    expect(useGameStore.getState().game).toBe(game)
    expect(JSON.parse(useGameStore.getState().exportJson())).toEqual(game)

    useGameStore.getState().commit(game, { sync: false })
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY))).toEqual(game)
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toContain('commitment')

    await useGameStore.getState().push()
    expect(mocks.api.putSave).toHaveBeenCalledWith(game, 0, false)
    expect(useGameStore.getState().saveSyncPending).toBe(false)
  })

  it('loads the overview from the verified server identity', async () => {
    authenticate()
    mocks.api.getCommitmentOverview.mockResolvedValue({ ...overview, active: { id: 'server-id' }, ok: true, status: 200 })

    const result = await useGameStore.getState().loadCommitmentOverview()

    expect(result).toMatchObject({ status: 'loaded', overview: { active: { id: 'server-id' } } })
    expect(mocks.api.me).toHaveBeenCalledOnce()
    expect(mocks.api.getCommitmentOverview).toHaveBeenCalledOnce()
    expect(useGameStore.getState().commitmentAccount).toBe('alice')
    expect(useGameStore.getState().commitmentOverview.active.id).toBe('server-id')
  })

  it('does not retain another account overview when the current request fails', async () => {
    authenticate()
    useGameStore.setState({
      commitmentAccount: 'bob',
      commitmentOverview: { active: { id: 'bob-private' }, history: [], nextCursor: null },
    })
    mocks.api.getCommitmentOverview.mockResolvedValue({ ok: false, error: 'offline' })

    const result = await useGameStore.getState().loadCommitmentOverview()

    expect(result).toMatchObject({ status: 'offline' })
    expect(useGameStore.getState().commitmentAccount).toBe('alice')
    expect(useGameStore.getState().commitmentOverview).toBeNull()
  })

  it('does not fetch an overview when the authenticated server identity differs', async () => {
    authenticate()
    mocks.api.me.mockResolvedValue({ ok: true, username: 'bob', verified: true })

    const result = await useGameStore.getState().loadCommitmentOverview()

    expect(result).toMatchObject({ status: 'blocked', reason: 'account-mismatch' })
    expect(mocks.api.getCommitmentOverview).not.toHaveBeenCalled()
    expect(useGameStore.getState().auth).toBeNull()
    expect(useGameStore.getState().commitmentOverview).toBeNull()
  })

  it('ignores a stale overview response after the account changes', async () => {
    authenticate()
    let resolveIdentity
    mocks.api.me.mockReturnValue(new Promise((resolve) => { resolveIdentity = resolve }))
    const pendingLoad = useGameStore.getState().loadCommitmentOverview()

    await useGameStore.getState().signIn('login', 'bob', 'password')
    resolveIdentity({ ok: true, username: 'alice', verified: true })

    expect(await pendingLoad).toMatchObject({ status: 'blocked', reason: 'account-mismatch' })
    expect(useGameStore.getState().commitmentAccount).toBeNull()
    expect(useGameStore.getState().commitmentOverview).toBeNull()
    expect(mocks.api.getCommitmentOverview).not.toHaveBeenCalled()
  })

  it('enqueues for the authenticated identity and reports local queueing only', async () => {
    authenticate()
    const operation = { type: 'accept', operationIdentity: '11111111-1111-4111-8111-111111111111', payload: stagePayload }
    const queued = { status: 'queued', operation: { operationId: 'local-id', type: 'accept' } }
    mocks.outbox.enqueueCommitmentOperation.mockReturnValue(queued)
    mocks.outbox.getCommitmentOutbox.mockReturnValue({ status: 'ready', operations: [queued.operation] })
    useGameStore.setState({ sync: { status: 'ok', at: null, error: null } })

    const result = await useGameStore.getState().enqueueCommitmentOperation(operation)

    expect(mocks.outbox.enqueueCommitmentOperation).toHaveBeenCalledWith('alice', operation)
    expect(result).toEqual(queued)
    expect(useGameStore.getState().commitmentSyncStatus).toBe('queued')
    expect(useGameStore.getState().commitmentQueue).toEqual([queued.operation])
  })

  it('blocks unverified users and known-unsynchronized saves from acceptance', async () => {
    authenticate()
    mocks.api.me.mockResolvedValue({ ok: true, username: 'alice', verified: false })

    const unverified = await useGameStore.getState().enqueueCommitmentOperation({ type: 'accept' })
    expect(unverified).toMatchObject({ status: 'blocked', reason: 'verification-required' })
    expect(mocks.outbox.enqueueCommitmentOperation).not.toHaveBeenCalled()

    mocks.api.me.mockResolvedValue({ ok: true, username: 'alice', verified: true })
    useGameStore.setState({ auth: { ...aliceAuth, syncReady: false }, sync: { status: 'idle', at: null, error: null } })
    const unsynchronized = await useGameStore.getState().enqueueCommitmentOperation({ type: 'accept' })

    expect(unsynchronized).toMatchObject({ status: 'blocked', reason: 'save-not-synchronized' })
    expect(mocks.outbox.enqueueCommitmentOperation).not.toHaveBeenCalled()
  })

  it('blocks acceptance while a local save upload is pending even when sync status says ok', async () => {
    authenticate()
    useGameStore.setState({
      sync: { status: 'ok', at: '2026-11-18T12:00:00.000Z', error: null },
      saveSyncPending: true,
    })

    const result = await useGameStore.getState().enqueueCommitmentOperation({
      type: 'accept',
      operationIdentity: '22222222-2222-4222-8222-222222222222',
      payload: stagePayload,
    })

    expect(result).toMatchObject({ status: 'blocked', reason: 'save-not-synchronized' })
    expect(mocks.outbox.enqueueCommitmentOperation).not.toHaveBeenCalled()
  })

  it('keeps the save pending when it changes during an upload', async () => {
    authenticate()
    const uploadedGame = createInitialState({ name: 'Before upload' })
    const editedGame = createInitialState({ name: 'Edited during upload' })
    let finishUpload
    mocks.api.putSave.mockReturnValue(new Promise((resolve) => { finishUpload = resolve }))
    useGameStore.setState({
      game: uploadedGame,
      sync: { status: 'ok', at: null, error: null },
      saveSyncPending: true,
    })

    const upload = useGameStore.getState().push()
    useGameStore.getState().commit(editedGame, { sync: false })
    finishUpload({ ok: true, revision: 2, updatedAt: '2026-11-18T12:00:00.000Z' })
    await upload

    expect(mocks.api.putSave).toHaveBeenCalledWith(uploadedGame, 0, false)
    expect(useGameStore.getState().game).toBe(editedGame)
    expect(useGameStore.getState().sync.status).toBe('ok')
    expect(useGameStore.getState().saveSyncPending).toBe(true)
  })

  it('does not drain a persisted acceptance while the latest player save is pending', async () => {
    authenticate()
    const queuedAcceptance = {
      operationId: 'pending-acceptance',
      operationIdentity: '33333333-3333-4333-8333-333333333333',
      type: 'accept',
      payload: { gateId: 'beast-01', questId: 'beast-01-day-1', durationHours: 24, timeZone: 'UTC' },
      state: 'pending',
      idempotencyKey: 'persisted-key',
    }
    useGameStore.setState({
      sync: { status: 'ok', at: null, error: null },
      saveSyncPending: true,
    })
    mocks.outbox.getCommitmentOutbox.mockReturnValue({ status: 'ready', operations: [queuedAcceptance] })

    const result = await useGameStore.getState().drainCommitmentOutbox()

    expect(result).toMatchObject({ status: 'blocked', reason: 'save-not-synchronized' })
    expect(mocks.outbox.drainCommitmentOutbox).not.toHaveBeenCalled()
    expect(useGameStore.getState().commitmentQueue).toEqual([queuedAcceptance])
  })

  it('explicitly drains the current account queue and refreshes after settlement', async () => {
    authenticate()
    const settledOperation = { operationId: 'local-id', state: 'settled', serverResult: { id: 'server-id' } }
    mocks.outbox.drainCommitmentOutbox.mockResolvedValue({ status: 'settled', settled: [settledOperation], remaining: 0 })
    mocks.outbox.getCommitmentOutbox.mockReturnValue({ status: 'ready', operations: [settledOperation] })
    mocks.api.getCommitmentOverview.mockResolvedValue({
      ...overview,
      active: { id: 'server-id' },
      ok: true,
      status: 200,
    })

    const result = await useGameStore.getState().drainCommitmentOutbox()

    expect(mocks.outbox.drainCommitmentOutbox).toHaveBeenCalledOnce()
    expect(mocks.outbox.drainCommitmentOutbox).toHaveBeenCalledWith('alice')
    expect(mocks.api.getCommitmentOverview).toHaveBeenCalledOnce()
    expect(result.overviewRefresh.status).toBe('loaded')
    expect(useGameStore.getState().commitmentOverview.active.id).toBe('server-id')
    expect(useGameStore.getState().commitmentQueue).toEqual([settledOperation])
  })

  it.each([
    ['authentication-required', 'blocked'],
    ['verification-required', 'blocked'],
    ['rate-limited', 'rate-limited'],
    ['server-failure', 'error'],
  ])('preserves %s delivery outcomes in store state', async (reason, expectedStatus) => {
    authenticate()
    const pending = { operationId: 'local-id', state: reason === 'authentication-required' ? 'auth-required' : 'pending' }
    mocks.outbox.drainCommitmentOutbox.mockResolvedValue({
      status: 'paused',
      reason,
      retryAfterAt: reason === 'rate-limited' ? '2030-01-01T00:00:00.000Z' : undefined,
      settled: [],
    })
    mocks.outbox.getCommitmentOutbox.mockReturnValue({ status: 'ready', operations: [pending] })

    await useGameStore.getState().drainCommitmentOutbox()

    expect(useGameStore.getState().commitmentSyncStatus).toBe(expectedStatus)
    expect(useGameStore.getState().commitmentQueue).toEqual([pending])
    expect(mocks.outbox.clearSettledCommitmentOperations).not.toHaveBeenCalled()
    if (reason === 'rate-limited') {
      expect(useGameStore.getState().commitmentError.retryAfterAt).toBe('2030-01-01T00:00:00.000Z')
    }
  })

  it('preserves reconciliation-required and attention-required outcomes', async () => {
    authenticate()
    const conflicted = { operationId: 'conflict-id', state: 'reconciliation-required' }
    mocks.outbox.drainCommitmentOutbox.mockResolvedValue({
      status: 'reconciliation-required',
      operation: conflicted,
      settled: [],
    })
    mocks.outbox.getCommitmentOutbox.mockReturnValue({ status: 'ready', operations: [conflicted] })

    await useGameStore.getState().drainCommitmentOutbox()
    expect(useGameStore.getState().commitmentSyncStatus).toBe('reconciliation-required')
    expect(useGameStore.getState().commitmentQueue).toEqual([conflicted])

    const attention = { operationId: 'attention-id', state: 'attention-required' }
    mocks.outbox.drainCommitmentOutbox.mockResolvedValue({ status: 'attention-required', operation: attention, settled: [] })
    mocks.outbox.getCommitmentOutbox.mockReturnValue({ status: 'ready', operations: [attention] })
    await useGameStore.getState().drainCommitmentOutbox()

    expect(useGameStore.getState().commitmentSyncStatus).toBe('attention-required')
    expect(useGameStore.getState().commitmentQueue).toEqual([attention])
  })

  it('surfaces outbox storage failures without attempting to clear them', async () => {
    authenticate()
    mocks.outbox.enqueueCommitmentOperation.mockReturnValue({ status: 'storage-error', error: 'storage-unavailable' })

    const result = await useGameStore.getState().enqueueCommitmentOperation({ type: 'complete' })

    expect(result).toMatchObject({ status: 'storage-error' })
    expect(useGameStore.getState().commitmentError).toMatchObject({ kind: 'storage-error', code: 'storage-unavailable' })
    expect(mocks.outbox.clearSettledCommitmentOperations).not.toHaveBeenCalled()
  })

  it('resets memory on account changes and sign-out without deleting queued operations', async () => {
    authenticate()
    useGameStore.setState({
      commitmentAccount: 'alice',
      commitmentOverview: overview,
      commitmentQueue: [{ operationId: 'pending-id' }],
    })
    mocks.api.auth.mockResolvedValue({ ok: true, token: 'bob-secret', username: 'Bob' })

    await useGameStore.getState().signIn('login', 'bob', 'password')

    expect(useGameStore.getState().commitmentOverview).toBeNull()
    expect(useGameStore.getState().commitmentQueue).toEqual([])
    expect(mocks.outbox.clearSettledCommitmentOperations).not.toHaveBeenCalled()

    useGameStore.setState({ commitmentAccount: 'bob', commitmentOverview: overview, commitmentQueue: [{ operationId: 'bob-pending' }] })
    await useGameStore.getState().signOut()
    expect(useGameStore.getState().commitmentAccount).toBeNull()
    expect(useGameStore.getState().commitmentOverview).toBeNull()
    expect(useGameStore.getState().commitmentQueue).toEqual([])
    expect(mocks.outbox.clearSettledCommitmentOperations).not.toHaveBeenCalled()
  })

  it('never drains a previous account queue after a local account switch', async () => {
    authenticate({ token: 'bob-secret', username: 'Bob', syncReady: true })
    useGameStore.setState({
      commitmentAccount: 'alice',
      commitmentOverview: { active: { id: 'alice-only' }, history: [], nextCursor: null },
    })

    await useGameStore.getState().drainCommitmentOutbox()

    expect(mocks.outbox.drainCommitmentOutbox).toHaveBeenCalledWith('bob')
    expect(mocks.outbox.drainCommitmentOutbox).not.toHaveBeenCalledWith('alice')
    expect(useGameStore.getState().commitmentOverview).toBeNull()
  })

  it('keeps commitment actions out of progression commits and does not expose tokens in commitment state', async () => {
    authenticate()
    const game = createInitialState({ name: 'Commitment store test' })
    const commit = vi.fn()
    useGameStore.setState({ game, commit, sync: { status: 'ok', at: null, error: null } })
    mocks.outbox.enqueueCommitmentOperation.mockReturnValue({ status: 'queued' })

    await useGameStore.getState().loadCommitmentOverview()
    await useGameStore.getState().enqueueCommitmentOperation({ type: 'complete' })
    await useGameStore.getState().drainCommitmentOutbox()
    await useGameStore.getState().refreshCommitmentState()
    useGameStore.getState().resetCommitmentState()

    expect(commit).not.toHaveBeenCalled()
    expect(useGameStore.getState().game).toBe(game)
    const commitmentState = {
      overview: useGameStore.getState().commitmentOverview,
      queue: useGameStore.getState().commitmentQueue,
      syncStatus: useGameStore.getState().commitmentSyncStatus,
      error: useGameStore.getState().commitmentError,
      lastSyncedAt: useGameStore.getState().commitmentLastSyncedAt,
      account: useGameStore.getState().commitmentAccount,
    }
    expect(JSON.stringify(commitmentState)).not.toContain('alice-secret')
  })
})
