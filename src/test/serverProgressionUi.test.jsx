import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import Gate from '@/pages/Gate'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'
import { api } from '@/services/api/client'
import { createStorage, createLocalStorageAdapter } from '@/services/storage/storage'

const storage = createStorage(createLocalStorageAdapter())

function renderGate(gateId = 'beast-01') {
  return render(
    <MemoryRouter initialEntries={[`/gate/${gateId}`]}>
      <Routes>
        <Route path="/gate/:gateId" element={<Gate />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Part E: Server-owned progression UI wiring (behind serverProgression flag)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    const initial = createInitialState({ name: 'Seeker' })
    storage.save(initial)
    useGameStore.setState({
      game: initial,
      status: 'ready',
      lastResult: null,
      lastCompletion: null,
      serverProgression: true,
      auth: { token: 'test-token', username: 'seeker', syncReady: true },
    })
  })

  it('PROOF[P-PROG-06] Gate submits once via POST /api/progression/stage-submissions with Idempotency-Key, no PUT /api/save, and shows server reward breakdown (with negative control)', async () => {
    const postSpy = vi.spyOn(api, 'submitStageSubmission').mockResolvedValue({
      ok: true,
      rewards: { xp: 25, cp: 3, ap: 1 },
      level: { level: 1, intoLevel: 25, toNext: 200 },
      semanticStatus: 'SEMANTIC_OFF',
      state: {
        player: { ...useGameStore.getState().game.player, xp: 25, cp: 3, ap: 1 },
        progress: {
          ...useGameStore.getState().game.progress,
          questsCompleted: 1,
        },
      },
    })
    const putSaveSpy = vi.spyOn(api, 'putSave').mockResolvedValue({ ok: true })

    renderGate('beast-01')
    fireEvent.click(screen.getByRole('button', { name: /Begin/i }))

    const textboxes = screen.getAllByRole('textbox')
    fireEvent.change(textboxes[0], { target: { value: 'At my desk this morning.' } })
    fireEvent.change(textboxes[1], { target: { value: 'I placed the phone in another room and worked for 25 minutes.' } })
    fireEvent.change(textboxes[2], { target: { value: 'Removing visual cues stopped the urge to switch tabs.' } })

    fireEvent.click(screen.getByRole('button', { name: /check and seal this stage/i }))

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledTimes(1)
    })
    expect(putSaveSpy).not.toHaveBeenCalled()
    expect(postSpy.mock.calls[0][1]).toMatch(/^stage:beast-01-day-1:/)
    expect(useGameStore.getState().game.player.xp).toBe(25)
    expect(screen.getByText(/\+25 XP/i)).toBeInTheDocument()

    // Negative control: when serverProgression is false, local complete path runs and submitStageSubmission is NOT called
    postSpy.mockClear()
    useGameStore.setState({
      game: createInitialState({ name: 'Seeker' }),
      serverProgression: false,
      lastResult: null,
    })
    renderGate('beast-01')
    fireEvent.click(screen.getAllByRole('button', { name: /Begin/i })[0])
    const tbs2 = screen.getAllByRole('textbox')
    fireEvent.change(tbs2[0], { target: { value: 'At my desk this morning.' } })
    fireEvent.change(tbs2[1], { target: { value: 'I placed the phone in another room and worked for 25 minutes.' } })
    fireEvent.change(tbs2[2], { target: { value: 'Removing visual cues stopped the urge to switch tabs.' } })
    fireEvent.click(screen.getAllByRole('button', { name: /check and seal this stage/i })[0])
    expect(postSpy).not.toHaveBeenCalled()
  })

  it('PROOF[P-PROG-07] editing XP in localStorage is overwritten by the next server fetch (with negative control)', async () => {
    const tampered = createInitialState({ name: 'Seeker' })
    tampered.player.xp = 999999
    storage.save(tampered)
    useGameStore.getState().load()
    expect(useGameStore.getState().game.player.xp).toBe(999999)

    vi.spyOn(api, 'getProgressionToday').mockResolvedValue({
      ok: true,
      serverProgression: true,
      state: {
        player: { ...createInitialState({ name: 'Seeker' }).player, xp: 40 },
        progress: createInitialState({ name: 'Seeker' }).progress,
      },
    })

    await useGameStore.getState().refreshServerProgression()
    expect(useGameStore.getState().game.player.xp).toBe(40)
    expect(storage.load().data.player.xp).toBe(40)

    // Negative control: when serverProgression is false, local XP is NOT overwritten
    tampered.player.xp = 777
    storage.save(tampered)
    useGameStore.getState().load()
    api.getProgressionToday.mockResolvedValue({ ok: true, serverProgression: false })
    await useGameStore.getState().refreshServerProgression()
    expect(useGameStore.getState().game.player.xp).toBe(777)
  })

  it('PROOF[P-PROG-08] needs-revision keeps draft and awards nothing; error codes and unreachable server show authored copy', async () => {
    const postSpy = vi.spyOn(api, 'submitStageSubmission').mockResolvedValueOnce({
      ok: false,
      error: 'needs-revision',
      decision: 'NEEDS_REVISION',
      rewards: { xp: 0, cp: 0, ap: 0 },
    })

    renderGate('beast-01')
    fireEvent.click(screen.getByRole('button', { name: /Begin/i }))
    const textboxes = screen.getAllByRole('textbox')
    fireEvent.change(textboxes[1], { target: { value: 'Too brief' } })
    fireEvent.click(screen.getByRole('button', { name: /check and seal this stage/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Almost there/i)
    })
    expect(useGameStore.getState().game.player.xp).toBe(0)
    expect(screen.getAllByRole('textbox')[1].value).toBe('Too brief')

    // Error code copy: daily-stage-limit
    postSpy.mockResolvedValueOnce({ ok: false, error: 'daily-stage-limit' })
    fireEvent.click(screen.getByRole('button', { name: /check and seal this stage/i }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/already completed/i)
    })

    // Unreachable server keeps draft and shows try-again copy with no local reward
    postSpy.mockRejectedValueOnce(new Error('Network down'))
    fireEvent.click(screen.getByRole('button', { name: /check and seal this stage/i }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Could not reach the server/i)
    })
    expect(useGameStore.getState().game.player.xp).toBe(0)
    expect(screen.getAllByRole('textbox')[1].value).toBe('Too brief')
  })
})
