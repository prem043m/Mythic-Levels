import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Settings from '@/pages/Settings'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'
import { api } from '@/services/api/client'

describe('Settings Live Engine Status Strip', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    useGameStore.setState({
      game: createInitialState({
        name: 'Seeker',
        shadow: 'Distraction',
        primaryGoal: 'Deep Work',
      }),
      auth: { token: 'test-token', username: 'seeker' },
      serverProgression: true,
    })
  })

  it('renders Gate Evaluator and Side Quest Generator pills and handles Test connection ping', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue({ ok: true, semanticConsent: true })
    vi.spyOn(api, 'getProgressionHealth')
      .mockResolvedValueOnce({
        ok: true,
        aiStatus: {
          evaluator: { status: 'live', mode: 'gemini', label: 'Gemini Live' },
          questGenerator: { status: 'live', label: 'Personalized' },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        aiStatus: {
          evaluator: { status: 'live', mode: 'gemini', label: 'Gemini Live' },
          questGenerator: { status: 'live', label: 'Personalized' },
        },
        ping: { ok: true, latencyMs: 142, errorCode: null },
      })

    render(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('tab', { name: /Account & Sync/i }))

    await waitFor(() => {
      expect(screen.getByText('Gemini Live')).toBeInTheDocument()
    })
    expect(screen.getByText('Semantic Review:')).toBeInTheDocument()
    expect(screen.getByText('On')).toBeInTheDocument()
    expect(screen.getByText('Personalized')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Test connection/i }))
    await waitFor(() => {
      expect(screen.getByText(/✓ Responding · 142ms/)).toBeInTheDocument()
    })
  })

  it('flips Gate Evaluator pill to Structured Check when ping=1 fails', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue({ ok: true, semanticConsent: true })
    vi.spyOn(api, 'getProgressionHealth')
      .mockResolvedValueOnce({
        ok: true,
        aiStatus: {
          evaluator: { status: 'live', mode: 'gemini', label: 'Gemini Live' },
          questGenerator: { status: 'live', label: 'Personalized' },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        aiStatus: {
          evaluator: { status: 'live', mode: 'gemini', label: 'Gemini Live' },
          questGenerator: { status: 'live', label: 'Personalized' },
        },
        ping: { ok: false, latencyMs: 85, errorCode: 'PROVIDER_UNAVAILABLE' },
      })

    render(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('tab', { name: /Account & Sync/i }))

    await waitFor(() => {
      expect(screen.getByText('Gemini Live')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Test connection/i }))
    await waitFor(() => {
      expect(screen.getByText('Structured Check')).toBeInTheDocument()
    })
    expect(screen.getByText('Fallback')).toBeInTheDocument()
    expect(screen.getByText(/Fallback active \(PROVIDER_UNAVAILABLE\)/)).toBeInTheDocument()
  })
})
