import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, setAuth, setUnauthorizedHandler } from '@/services/api/client'
import { useGameStore } from '@/store/useGameStore'

describe('Fix #2: global 401 session-expiry handling', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setUnauthorizedHandler(() => useGameStore.getState().handleSessionExpired())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    window.localStorage.clear()
  })

  it('clears auth and serverProgression when an authenticated request returns 401', async () => {
    setAuth({ token: 'expired-token', username: 'prem', syncReady: true })
    useGameStore.setState({
      auth: { token: 'expired-token', username: 'prem', syncReady: true },
      serverProgression: true,
      serverHasSave: true,
      semanticGates: [{ id: 'approvals', ok: true }],
      saveSyncPending: true,
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      headers: new Headers(),
      json: async () => ({ error: 'unauthorized' }),
    }))

    const res = await api.me()
    expect(res.ok).toBe(false)
    expect(res.status).toBe(401)

    const state = useGameStore.getState()
    expect(state.auth).toBeNull()
    expect(window.localStorage.getItem('mythic-levels:auth')).toBeNull()
    expect(state.serverProgression).toBe(false)
    expect(state.serverHasSave).toBe(false)
    expect(state.semanticGates).toEqual([])
    expect(state.saveSyncPending).toBe(false)
    expect(state.sync.status).toBe('error')
    expect(state.sync.error).toBe('Session expired — sign in again.')
  })

  it('does not trigger onUnauthorized on public /auth/login 401 responses', async () => {
    const spy = vi.fn()
    setUnauthorizedHandler(spy)
    setAuth({ token: 'existing-token', username: 'prem' })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      headers: new Headers(),
      json: async () => ({ error: 'invalid-credentials' }),
    }))

    const res = await api.auth('login', 'prem', 'wrong-pass')
    expect(res.ok).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })
})
