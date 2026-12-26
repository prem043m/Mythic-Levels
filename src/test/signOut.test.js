import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEY } from '@/config/constants'
import { createInitialState } from '@/services/progression/engine'
import { api, setAuth } from '@/services/api/client'
import { useGameStore } from '@/store/useGameStore'

describe('Fix #1: signOut clean state reset', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('clears auth, localStorage save, serverProgression, and transient state even if logout fails', async () => {
    const premState = createInitialState({ name: 'Prem' })
    premState.player.xp = 900
    premState.player.currentGate = 3
    premState.settings.semanticAdvisory = true

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(premState))
    setAuth({ token: 'live-token', username: 'prem', syncReady: true })

    useGameStore.setState({
      auth: { token: 'live-token', username: 'prem', syncReady: true },
      game: premState,
      serverProgression: true,
      serverHasSave: true,
      semanticGates: [{ id: 'approvals', ok: true }],
      lastResult: { xp: 30 },
      lastCompletion: { xp: 30, text: 'Quest complete' },
      saveSyncPending: true,
      saveError: true,
    })

    vi.spyOn(api, 'logout').mockRejectedValue(new Error('network-down'))

    await useGameStore.getState().signOut()

    const next = useGameStore.getState()
    expect(next.auth).toBeNull()
    expect(next.status).toBe('new')
    expect(window.localStorage.getItem('mythic-levels:auth')).toBeNull()
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(next.game.player.name).toBe('Seeker')
    expect(next.game.player.xp).toBe(0)
    expect(next.game.player.currentGate).toBe(1)
    expect(Boolean(next.game.settings.semanticAdvisory)).toBe(false)
    expect(next.serverProgression).toBe(false)
    expect(next.serverHasSave).toBe(false)
    expect(next.semanticGates).toEqual([])
    expect(next.lastResult).toBeNull()
    expect(next.lastCompletion).toBeNull()
    expect(next.saveSyncPending).toBe(false)
    expect(next.saveError).toBe(false)
  })
})
