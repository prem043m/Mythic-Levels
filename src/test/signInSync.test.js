import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialState } from '@/services/progression/engine'
import { api } from '@/services/api/client'
import { useGameStore } from '@/store/useGameStore'

describe('Fix #3: auto-pull cloud save on sign-in', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('automatically pulls cloud save when signing in with a fresh guest state', async () => {
    const freshGuest = createInitialState({ name: 'Seeker' })
    const cloudSave = createInitialState({ name: 'Prem' })
    cloudSave.player.xp = 450
    cloudSave.player.currentGate = 3
    cloudSave.progress.questsCompleted = 17

    useGameStore.setState({
      auth: null,
      status: 'new',
      game: freshGuest,
      saveSyncPending: false,
    })

    vi.spyOn(api, 'auth').mockResolvedValue({
      ok: true,
      token: 'fresh-token',
      username: 'prem',
      user: { username: 'prem', hasSave: true },
    })
    const progSpy = vi.spyOn(api, 'getProgressionToday').mockResolvedValue({
      ok: true,
      hasSave: true,
      serverProgression: false,
      semanticGates: [],
    })
    const getSaveSpy = vi.spyOn(api, 'getSave').mockResolvedValue({
      ok: true,
      state: cloudSave,
      revision: 5,
      updatedAt: '2026-12-26T00:00:00.000Z',
    })
    const putSaveSpy = vi.spyOn(api, 'putSave')

    const res = await useGameStore.getState().signIn('login', 'prem', 'password123')

    expect(res.ok).toBe(true)
    expect(getSaveSpy).toHaveBeenCalledOnce()
    expect(progSpy).toHaveBeenCalled()
    expect(putSaveSpy).not.toHaveBeenCalled()

    const state = useGameStore.getState()
    expect(state.game.player.name).toBe('Prem')
    expect(state.game.player.xp).toBe(450)
    expect(state.game.player.currentGate).toBe(3)
    expect(state.saveSyncPending).toBe(false)
    expect(state.auth.syncReady).toBe(true)
    expect(state.auth.revision).toBe(5)
  })

  it('sends browser IANA timezone to PUT /api/settings on first sign-in', async () => {
    useGameStore.setState({
      auth: null,
      status: 'new',
      game: createInitialState({ name: 'Seeker' }),
      saveSyncPending: false,
    })

    vi.spyOn(api, 'auth').mockResolvedValue({
      ok: true,
      token: 'fresh-token',
      username: 'tzseeker',
      user: { username: 'tzseeker', hasSave: false },
    })
    const updateSettingsSpy = vi.spyOn(api, 'updateSettings').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'getProgressionToday').mockResolvedValue({
      ok: true,
      hasSave: false,
      serverProgression: false,
      semanticGates: [],
    })
    vi.spyOn(api, 'getSave').mockResolvedValue({ ok: true, state: null })

    const expectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone
    await useGameStore.getState().signIn('login', 'tzseeker', 'password123')

    expect(updateSettingsSpy).toHaveBeenCalledWith({ timeZone: expectedTz })
  })
})
