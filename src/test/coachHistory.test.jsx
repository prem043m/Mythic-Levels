import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Coach from '@/pages/Coach'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'
import { api } from '@/services/api/client'
import { COACH_HISTORY_KEY } from '@/services/coach/history'

describe('Coach (#/coach) persistent conversation history', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    useGameStore.setState({
      game: createInitialState({ name: 'Seeker' }),
      auth: { token: 'test-token', username: 'prem' },
    })
  })

  it('persists Q&A across remount, supports Clear history, and clears on signOut()', async () => {
    vi.spyOn(api, 'me').mockResolvedValue({ ok: true, verified: true })
    vi.spyOn(api, 'coach').mockResolvedValue({
      ok: true,
      answer: 'Pause for one breath before answering the urge.',
      sources: [{ id: 's1', gateId: 'beast-03', label: 'The Goblin of Restless Desire' }],
    })
    vi.spyOn(api, 'logout').mockResolvedValue({ ok: true })

    const { unmount } = render(
      <MemoryRouter>
        <Coach />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('button', { name: /Clear history/i })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Ask the coach/i), {
      target: { value: 'How do I handle restless desire?' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Ask$/i }))

    await waitFor(() => {
      expect(screen.getByText(/Pause for one breath before answering the urge\./)).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /Clear history/i })).toBeInTheDocument()
    expect(localStorage.getItem(COACH_HISTORY_KEY)).toContain('How do I handle restless desire?')

    // Remount preserves thread
    unmount()
    render(
      <MemoryRouter>
        <Coach />
      </MemoryRouter>,
    )
    expect(screen.getByText('How do I handle restless desire?')).toBeInTheDocument()
    expect(screen.getByText(/Pause for one breath before answering the urge\./)).toBeInTheDocument()

    // Clear history removes thread and storage
    fireEvent.click(screen.getByRole('button', { name: /Clear history/i }))
    expect(screen.queryByText('How do I handle restless desire?')).not.toBeInTheDocument()
    expect(localStorage.getItem(COACH_HISTORY_KEY)).toBeNull()

    // Re-add and verify signOut() clears it
    fireEvent.change(screen.getByLabelText(/Ask the coach/i), {
      target: { value: 'Another coach question?' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Ask$/i }))
    await waitFor(() => {
      expect(localStorage.getItem(COACH_HISTORY_KEY)).toContain('Another coach question?')
    })
    await useGameStore.getState().signOut()
    expect(localStorage.getItem(COACH_HISTORY_KEY)).toBeNull()
  })
})
