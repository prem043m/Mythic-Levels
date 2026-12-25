import { create } from 'zustand'
import { createStorage, createLocalStorageAdapter } from '@/services/storage/storage'
import {
  createInitialState, completeQuest, enterGate, upsertReflection,
  deleteReflection, saveDailyPlan, validateLoadedState, normalizeLoadedState, ritualAction, reviseEvidence, sealStage,
} from '@/services/progression/engine'
import { applySettings } from '@/services/settings/settings'
import { api, getAuth, setAuth } from '@/services/api/client'
import { createCommitmentOutbox } from '@/services/commitments/outbox'
import { todayKey } from '@/utils/dates'

const storage = createStorage(createLocalStorageAdapter())
const commitmentOutbox = createCommitmentOutbox()
let pushTimer
let localSaveVersion = 0

function accountIdentity(auth) {
  if (!auth || typeof auth.token !== 'string' || auth.token.length === 0 || typeof auth.username !== 'string') return null
  const username = auth.username.trim().toLowerCase()
  return username || null
}

function commitmentStatusFromResult(result) {
  if (!result) return 'error'
  if (result.status === 'queued') return 'queued'
  if (result.status === 'settled' || result.status === 'idle' || result.status === 'loaded' || result.status === 'ready' || result.status === 'cleared') return 'ready'
  if (result.status === 'reconciliation-required') return 'reconciliation-required'
  if (result.status === 'attention-required' || result.status === 'identity-conflict' || result.status === 'not-reconcilable') return 'attention-required'
  if (result.status === 'storage-error') return 'error'
  if (result.status === 'paused') {
    if (['rate-limited', 'retry-after-active', 'retry-after-unavailable'].includes(result.reason)) return 'rate-limited'
    if (result.reason === 'offline') return 'offline'
    if (['transient-failure', 'server-failure', 'identity-check-failed'].includes(result.reason)) return 'error'
    return 'blocked'
  }
  if (result.status === 'offline') return 'offline'
  return 'error'
}

function commitmentErrorFromResult(result, kind = result?.status) {
  if (!result || ['queued', 'settled', 'idle', 'loaded', 'ready', 'cleared'].includes(result.status)) return null
  const code = result.reason || result.error || result.status || 'unknown-error'
  return {
    kind: kind || 'error',
    code: typeof code === 'string' ? code : 'unknown-error',
    ...(Number.isInteger(result.httpStatus) ? { httpStatus: result.httpStatus } : {}),
    ...(Number.isInteger(result.status) ? { httpStatus: result.status } : {}),
    ...(result.retryAfterAt ? { retryAfterAt: result.retryAfterAt } : {}),
  }
}

function isCommitmentOverviewResponse(response) {
  return response
    && response.ok === true
    && Object.hasOwn(response, 'active')
    && Array.isArray(response.history)
    && (response.nextCursor === null || typeof response.nextCursor === 'string')
}

// Older saves may hold a duplicated achievement id (engine bug, now fixed). Clean on the way in.
const dedupe = (state) => {
  const list = state.player.achievements
  return new Set(list).size === list.length ? state : { ...state, player: { ...state.player, achievements: [...new Set(list)] } }
}

export function toCompletionSummary(res) {
  if (!res) return null
  const xp = res.rewards?.xp || 0
  const streak = typeof res.streak?.streak === 'number' ? res.streak.streak : null
  const mastery = typeof res.mastery === 'number' ? res.mastery : null
  const ascension = Boolean(res.ascension)
  const sealed = Boolean(res.sealed)
  const unlockedGate = Boolean(res.unlockedGate)

  const parts = []
  if (xp > 0) parts.push(`+${xp} XP`)
  if (ascension) parts.push('Gate completed')
  else if (sealed) parts.push('Stage sealed')
  if (streak != null && streak > 0) parts.push(`streak ${streak}`)

  const text = parts.length > 0 ? `Quest complete: ${parts.join(', ')}.` : 'Quest complete.'

  return {
    xp,
    streak,
    mastery,
    ascension,
    sealed,
    unlockedGate,
    text,
  }
}

export const useGameStore = create((set, get) => {
  const resetCommitmentState = () => set({
    commitmentOverview: null,
    commitmentQueue: [],
    commitmentSyncStatus: 'idle',
    commitmentError: null,
    commitmentLastSyncedAt: null,
    commitmentAccount: null,
  })

  const currentCommitmentAccount = () => accountIdentity(getAuth())
  const isCurrentCommitmentAccount = (account) => currentCommitmentAccount() === account
  const isSaveSynchronizedForAccount = (account) => {
    const state = get()
    if (state.serverProgression) {
      return accountIdentity(state.auth) === account
        && Boolean(state.auth?.token)
        && state.serverHasSave === true
    }
    return accountIdentity(state.auth) === account
      && state.auth?.syncReady === true
      && state.sync.status === 'ok'
      && state.saveSyncPending === false
      && !state.saveError
  }

  const beginCommitmentAccount = (account) => {
    if (get().commitmentAccount !== account) resetCommitmentState()
    set({ commitmentAccount: account })
  }

  const setCommitmentFailure = (status, kind, result, clearOverview = false) => set({
    commitmentSyncStatus: status,
    commitmentError: commitmentErrorFromResult(result, kind),
    ...(clearOverview ? { commitmentOverview: null } : {}),
  })

  const clearCommitmentAuth = (account, reason) => {
    if (!isCurrentCommitmentAccount(account)) return
    setAuth(null)
    set({ auth: null })
    resetCommitmentState()
    set({
      commitmentSyncStatus: 'blocked',
      commitmentError: { kind: reason, code: reason },
    })
  }

  const handleCommitmentApiFailure = (account, result) => {
    if (!isCurrentCommitmentAccount(account)) {
      return { status: 'blocked', reason: 'account-mismatch' }
    }
    if (result?.status === 401) {
      clearCommitmentAuth(account, 'authentication-required')
      return { status: 'blocked', reason: 'authentication-required' }
    }
    if (result?.status === 403 || result?.error === 'email-not-verified') {
      setCommitmentFailure('blocked', 'verification-required', result, true)
      return { status: 'blocked', reason: 'verification-required' }
    }
    const status = result?.error === 'offline' ? 'offline' : 'error'
    setCommitmentFailure(status, status === 'offline' ? 'offline' : 'http-error', result)
    return { status, error: result?.error || 'request-failed' }
  }

  const verifyCommitmentAccount = async (account) => {
    const identity = await api.me()
    if (!isCurrentCommitmentAccount(account)) {
      return { ok: false, result: { status: 'blocked', reason: 'account-mismatch' } }
    }
    if (!identity?.ok) {
      return { ok: false, result: handleCommitmentApiFailure(account, identity) }
    }
    if (typeof identity.username !== 'string' || identity.username.trim().toLowerCase() !== account) {
      clearCommitmentAuth(account, 'account-mismatch')
      return { ok: false, result: { status: 'blocked', reason: 'account-mismatch' } }
    }
    if (identity.verified !== true) {
      const result = { status: 403, error: 'email-not-verified' }
      setCommitmentFailure('blocked', 'verification-required', result, true)
      return { ok: false, result: { status: 'blocked', reason: 'verification-required' } }
    }
    return { ok: true }
  }

  return {
  game: null,
  status: 'loading', // loading | new | ready | error
  loadError: null,
  lastResult: null,
  lastCompletion: null,
  saveError: false,
  auth: getAuth(), // { token, username, syncReady } | null
  sync: { status: 'idle', at: null, error: null },
  saveSyncPending: false,
  serverProgression: false,
  serverHasSave: false,
  semanticGates: [],
  commitmentOverview: null,
  commitmentQueue: [],
  commitmentSyncStatus: 'idle',
  commitmentError: null,
  commitmentLastSyncedAt: null,
  commitmentAccount: null,

  load() {
    const res = storage.load()
    if (!res.ok) return set({ status: 'error', loadError: res.error })
    if (!res.data) return set({ status: 'new', saveSyncPending: false })
    if (!validateLoadedState(res.data)) return set({ status: 'error', loadError: 'invalid' })
    localSaveVersion += 1
    set({
      game: dedupe(normalizeLoadedState(res.data)),
      status: 'ready',
      saveSyncPending: true,
      lastCompletion: null,
    })
  },
  commit(state, { sync = true, serverConfirmed = false } = {}) {
    const next = dedupe(state)
    const saved = storage.save(next)
    localSaveVersion += 1
    set({ game: next, status: 'ready', saveError: !saved.ok, saveSyncPending: !serverConfirmed })
    const { auth } = get()
    if (sync && auth?.syncReady && get().sync.status !== 'conflict') {
      clearTimeout(pushTimer)
      pushTimer = setTimeout(() => get().push(), 1500)
    }
  },
  awaken(input) { get().commit(createInitialState(input)) },
  hydrateServerProgression(serverState) {
    const { game } = get()
    if (!game || !serverState) return
    const nextProgress = serverState.progress
      ? {
        ...serverState.progress,
        dailyPlans: game.progress?.dailyPlans || {},
        reflections: game.progress?.reflections || [],
      }
      : game.progress
    const next = dedupe({
      ...game,
      player: {
        ...game.player,
        ...(serverState.player || {}),
        name: game.player?.name,
        avatar: game.player?.avatar,
      },
      progress: nextProgress,
    })
    const saved = storage.save(next)
    localSaveVersion += 1
    set({ game: next, status: 'ready', saveError: !saved.ok, saveSyncPending: false })
  },
  async refreshServerProgression() {
    if (!get().auth?.token) return { ok: false, error: 'unauthorized' }
    try {
      const res = await api.getProgressionToday()
      if (!res?.ok) return res
      const enabled = Boolean(res.serverProgression)
      set({
        serverProgression: enabled,
        serverHasSave: Boolean(res.hasSave),
        semanticGates: Array.isArray(res.semanticGates) ? res.semanticGates : [],
      })
      if (enabled && res.state) {
        get().hydrateServerProgression(res.state)
      }
      return res
    } catch {
      return { ok: false, error: 'network-error' }
    }
  },
  async submitStageViaServer(gateId, questId, submission, durationMinutes, idempotencyKey) {
    try {
      const res = await api.submitStageSubmission(
        { gateId, questId, submission, durationMinutes },
        idempotencyKey,
      )
      if (!res?.ok) {
        return {
          ok: false,
          error: res?.error || 'server-error',
          decision: res?.decision || null,
          evaluation: res?.evaluation || null,
          alg13Category: res?.alg13Category || null,
          checkedBy: res?.checkedBy || 'keywords',
          semanticStatus: res?.semanticStatus || 'SEMANTIC_OFF',
          rewards: { xp: 0, cp: 0, ap: 0 },
        }
      }
      if (res.state) {
        get().hydrateServerProgression(res.state)
      } else if (res.player) {
        get().hydrateServerProgression({ player: res.player })
      }
      const resultPayload = {
        ok: true,
        rewards: res.rewards,
        level: res.level,
        achievements: res.newAchievements || [],
        titles: res.newTitles || [],
        gateId,
        questId,
        checkedBy: res.checkedBy || 'keywords',
        semanticStatus: res.semanticStatus || 'SEMANTIC_OFF',
        state: get().game,
      }
      set({
        lastResult: resultPayload,
        lastCompletion: toCompletionSummary(resultPayload),
      })
      return resultPayload
    } catch {
      return {
        ok: false,
        error: 'network-error',
        rewards: { xp: 0, cp: 0, ap: 0 },
      }
    }
  },
  // `input` is a guided submission ({ submission: {...} }) or, for older callers, a plain reflection string.
  complete(gateId, questId, input, durationMinutes) {
    const { game, commit } = get()
    const payload = typeof input === 'string' ? { reflection: input } : input
    // Date always comes from the local clock, never from the UI.
    const res = completeQuest(game, { gateId, questId, ...payload, durationMinutes, dateKey: todayKey() })
    if (res.ok) {
      commit(res.state)
      set({
        lastResult: res,
        lastCompletion: toCompletionSummary(res),
      })
    }
    else if (res.error === 'not-accepted') commit(res.state) // keep the draft so feedback and attempts survive a reload
    return res
  },
  enter(gateId) {
    const res = enterGate(get().game, gateId)
    if (res.ok) get().commit(res.state)
    return res
  },
  addReflection(text, gateId) {
    const res = upsertReflection(get().game, { text, gateId })
    if (res.ok) get().commit(res.state)
  },
  removeReflection(id) { get().commit(deleteReflection(get().game, id).state) },
  savePlan(plan) { get().commit(saveDailyPlan(get().game, { dateKey: plan.dateKey, plan }).state) },
  updateSettings(patch) { get().commit(applySettings(get().game, patch)) },
  ritual(gateId, action, payload) {
    const res = ritualAction(get().game, { gateId, action, payload, now: Date.now(), dateKey: todayKey() })
    if (res.ok) {
      get().commit(res.state)
      if (action === 'finish') {
        set({
          lastResult: res,
          lastCompletion: toCompletionSummary(res),
        })
      }
    }
    return res
  },
  revise(gateId, day, text) {
    const res = reviseEvidence(get().game, { gateId, day, text })
    if (res.ok) {
      get().commit(res.state)
      if (res.ascension || Object.keys(res.rewards || {}).length) {
        set({
          lastResult: res,
          lastCompletion: toCompletionSummary(res),
        })
      }
    }
    return res
  },
  // Recovery seal: see sealStage. Never grants rewards; only unblocks progress after repeated non-accepted attempts.
  seal(gateId, questId, durationMinutes) {
    const res = sealStage(get().game, { gateId, questId, durationMinutes, dateKey: todayKey() })
    if (res.ok) {
      get().commit(res.state)
      if (res.ascension) {
        set({
          lastResult: res,
          lastCompletion: toCompletionSummary(res),
        })
      }
    }
    return res
  },
  consumeCompletion() {
    const current = get().lastCompletion
    if (current) set({ lastCompletion: null })
    return current
  },
  clearResult() { set({ lastResult: null }) },
  exportJson() { return JSON.stringify(get().game, null, 2) },
  importSave(text) {
    let data
    try { data = JSON.parse(text) } catch { return { ok: false, error: 'not-json' } }
    if (!validateLoadedState(data)) return { ok: false, error: 'invalid-save' }
    get().commit(normalizeLoadedState(data))
    return { ok: true }
  },
  reset() {
    clearTimeout(pushTimer)
    storage.clear()
    localSaveVersion += 1
    set({ game: null, status: 'new', lastResult: null, lastCompletion: null, saveSyncPending: false })
  },

  async loadCommitmentOverview() {
    const account = currentCommitmentAccount()
    if (!account) {
      resetCommitmentState()
      set({
        commitmentSyncStatus: 'blocked',
        commitmentError: { kind: 'authentication-required', code: 'authentication-required' },
      })
      return { status: 'blocked', reason: 'authentication-required' }
    }

    beginCommitmentAccount(account)
    set({ commitmentSyncStatus: 'loading', commitmentError: null })
    const verified = await verifyCommitmentAccount(account)
    if (!verified.ok) return verified.result

    const response = await api.getCommitmentOverview()
    if (!isCurrentCommitmentAccount(account)) return { status: 'blocked', reason: 'account-mismatch' }
    if (!response?.ok) return handleCommitmentApiFailure(account, response)
    if (!isCommitmentOverviewResponse(response)) {
      const result = { error: 'invalid-response' }
      setCommitmentFailure('error', 'invalid-response', result)
      return { status: 'error', error: 'invalid-response' }
    }

    const overview = {
      active: response.active,
      history: response.history,
      nextCursor: response.nextCursor,
    }
    set({
      commitmentOverview: overview,
      commitmentSyncStatus: 'ready',
      commitmentError: null,
      commitmentLastSyncedAt: new Date().toISOString(),
      commitmentAccount: account,
    })
    return { status: 'loaded', overview }
  },

  async enqueueCommitmentOperation(operation) {
    const account = currentCommitmentAccount()
    if (!account) {
      resetCommitmentState()
      set({
        commitmentSyncStatus: 'blocked',
        commitmentError: { kind: 'authentication-required', code: 'authentication-required' },
      })
      return { status: 'blocked', reason: 'authentication-required' }
    }

    beginCommitmentAccount(account)
    const verified = await verifyCommitmentAccount(account)
    if (!verified.ok) return verified.result
    if (!isCurrentCommitmentAccount(account)) return { status: 'blocked', reason: 'account-mismatch' }

    if (['accept', 'recover'].includes(operation?.type) && !isSaveSynchronizedForAccount(account)) {
      const result = { reason: 'save-not-synchronized' }
      setCommitmentFailure('blocked', 'save-sync', result)
      return { status: 'blocked', reason: 'save-not-synchronized' }
    }

    let result
    try {
      result = commitmentOutbox.enqueueCommitmentOperation(account, operation)
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      result = { status: 'attention-required', error: 'invalid-operation' }
    }
    if (!isCurrentCommitmentAccount(account)) return { status: 'blocked', reason: 'account-mismatch' }

    if (result.status !== 'storage-error') {
      const queue = commitmentOutbox.getCommitmentOutbox(account)
      if (queue.status === 'ready') {
        set({ commitmentQueue: queue.operations })
      } else {
        setCommitmentFailure(commitmentStatusFromResult(queue), 'storage-error', queue)
        return queue
      }
    }
    set({
      commitmentSyncStatus: commitmentStatusFromResult(result),
      commitmentError: commitmentErrorFromResult(result),
      commitmentAccount: account,
    })
    return result
  },

  async drainCommitmentOutbox() {
    const account = currentCommitmentAccount()
    if (!account) {
      resetCommitmentState()
      set({
        commitmentSyncStatus: 'blocked',
        commitmentError: { kind: 'authentication-required', code: 'authentication-required' },
      })
      return { status: 'blocked', reason: 'authentication-required' }
    }

    beginCommitmentAccount(account)
    const queued = commitmentOutbox.getCommitmentOutbox(account)
    if (queued.status !== 'ready') {
      setCommitmentFailure(commitmentStatusFromResult(queued), 'outbox', queued)
      return queued
    }
    const nextOperation = queued.operations.find((operation) => operation.state !== 'settled')
    if (['pending', 'auth-required', 'rate-limited'].includes(nextOperation?.state)
      && ['accept', 'recover'].includes(nextOperation.type)
      && !isSaveSynchronizedForAccount(account)) {
      const blocked = {
        status: 'blocked',
        reason: 'save-not-synchronized',
        operationId: nextOperation.operationId,
      }
      set({
        commitmentQueue: queued.operations,
        commitmentSyncStatus: 'blocked',
        commitmentError: { kind: 'save-sync', code: 'save-not-synchronized' },
      })
      return blocked
    }
    set({ commitmentSyncStatus: 'draining', commitmentError: null })
    const result = await commitmentOutbox.drainCommitmentOutbox(account)
    if (!isCurrentCommitmentAccount(account)) return { status: 'blocked', reason: 'account-mismatch' }

    const queue = commitmentOutbox.getCommitmentOutbox(account)
    if (queue.status !== 'ready') {
      setCommitmentFailure(commitmentStatusFromResult(queue), 'storage-error', queue)
      return { ...result, queueError: queue }
    }
    set({ commitmentQueue: queue.operations, commitmentAccount: account })

    let overviewRefresh
    if (Array.isArray(result.settled) && result.settled.length > 0) {
      overviewRefresh = await get().loadCommitmentOverview()
      if (!isCurrentCommitmentAccount(account)) {
        return { ...result, overviewRefresh, status: 'blocked', reason: 'account-mismatch' }
      }
    }

    const status = commitmentStatusFromResult(result)
    if (status === 'ready' && overviewRefresh && overviewRefresh.status !== 'loaded') {
      return { ...result, overviewRefresh }
    }
    set({
      commitmentSyncStatus: status,
      commitmentError: commitmentErrorFromResult(result),
      commitmentAccount: account,
    })
    return overviewRefresh ? { ...result, overviewRefresh } : result
  },

  async refreshCommitmentState() {
    const account = currentCommitmentAccount()
    const overviewResult = await get().loadCommitmentOverview()
    if (!account || !isCurrentCommitmentAccount(account)) return overviewResult

    const queue = commitmentOutbox.getCommitmentOutbox(account)
    if (queue.status !== 'ready') {
      setCommitmentFailure(commitmentStatusFromResult(queue), 'storage-error', queue)
      return { status: queue.status, error: queue.error, overview: get().commitmentOverview }
    }
    set({ commitmentQueue: queue.operations, commitmentAccount: account })
    return {
      status: overviewResult.status,
      overview: get().commitmentOverview,
      queue: queue.operations,
    }
  },

  resetCommitmentState,

  // ---- account + sync -------------------------------------------------------
  async signIn(mode, username, password, email) {
    const r = await api.auth(mode, username, password, email)
    if (!r.ok) return r
    const auth = { token: r.token, username: r.username, syncReady: false }
    const nextAccount = accountIdentity(auth)
    if ((get().commitmentAccount && get().commitmentAccount !== nextAccount)
      || (currentCommitmentAccount() && currentCommitmentAccount() !== nextAccount)) {
      resetCommitmentState()
    }
    setAuth(auth)
    set({
      auth,
      sync: { status: 'idle', at: null, error: null },
      saveSyncPending: Boolean(get().game),
    })
    return r
  },
  async signOut() {
    clearTimeout(pushTimer)
    resetCommitmentState()
    await api.logout()
    setAuth(null)
    set({ auth: null, sync: { status: 'idle', at: null, error: null } })
  },
  _markReady(patch = {}) {
    const auth = { ...get().auth, syncReady: true, ...patch }
    setAuth(auth)
    set({ auth })
  },
  _fail(r) {
    if (r.status === 401) {
      setAuth(null)
      set({ auth: null })
      resetCommitmentState()
    }
    set({ sync: { status: 'error', at: null, error: r.error } })
    return r
  },
  async push(force = false) {
    const { auth, game } = get()
    if (!auth || !game) return { ok: false, error: 'unauthorized' }
    const uploadVersion = localSaveVersion
    set({ sync: { status: 'syncing', at: null, error: null } })
    const r = await api.putSave(game, auth.revision ?? 0, force)
    if (r.status === 409) {
      set({ sync: { status: 'conflict', at: r.updatedAt, error: 'conflict' }, saveSyncPending: true })
      return r
    }
    if (!r.ok) return get()._fail(r)
    get()._markReady({ revision: r.revision })
    set({
      sync: { status: 'ok', at: r.updatedAt, error: null },
      saveSyncPending: localSaveVersion !== uploadVersion,
    })
    return r
  },
  resolveConflict(choice) { return choice === 'mine' ? get().push(true) : get().pull() },
  async pull() {
    set({ sync: { status: 'syncing', at: null, error: null } })
    const r = await api.getSave()
    if (!r.ok) return get()._fail(r)
    if (!r.state) {
      get()._markReady({ revision: 0 })
      set({ sync: { status: 'ok', at: null, error: null }, saveSyncPending: Boolean(get().game) })
      return { ok: true, empty: true }
    }
    if (!validateLoadedState(r.state)) return get()._fail({ error: 'invalid-state' })
    get().commit(normalizeLoadedState(r.state), { sync: false, serverConfirmed: true })
    get()._markReady({ revision: r.revision })
    set({ sync: { status: 'ok', at: r.updatedAt, error: null } })
    await get().refreshServerProgression()
    return r
  },
  }
})
