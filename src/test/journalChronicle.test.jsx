import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Journal } from '@/pages/Others'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'

describe('The Chronicle (#/journal) Pathway -> Gate -> Stage view & deduplication', () => {
  beforeEach(() => {
    localStorage.clear()
    const initial = createInitialState({ name: 'Seeker' })
    initial.progress.reflections = [
      {
        id: 'dup-1',
        gateId: 'beast-02',
        questId: 'beast-02-day-1',
        text: 'Duplicate Troll reflection from Nov 25.',
        at: '2026-11-25T08:00:00.000Z',
        dateKey: '2026-11-25',
      },
      {
        id: 'dup-2',
        gateId: 'beast-02',
        questId: 'beast-02-day-1',
        text: 'Duplicate Troll reflection from Nov 25.',
        at: '2026-11-25T08:00:00.000Z',
        dateKey: '2026-11-25',
      },
      {
        id: 'personal-1',
        gateId: null,
        text: 'Freeform personal note without a gate.',
        at: '2026-12-20T09:00:00.000Z',
        dateKey: '2026-12-20',
      },
    ]
    initial.progress.gates['beast-03'] = {
      unlocked: true,
      days: {
        2: {
          completedAt: '2026-12-26T10:15:00.000Z',
          completedDate: '2026-12-26',
          reflection: 'Sealed Stage 2 reflection on The Goblin of Restless Desire.',
          semanticEvaluation: {
            tier: 'mythic',
            overallScore: 94,
            checkedBy: 'semantic',
          },
        },
      },
    }
    useGameStore.setState({ game: initial })
  })

  it('groups by Gate under Pathway filters, deduplicates repeated entries, and shows tier pills', () => {
    render(
      <MemoryRouter>
        <Journal />
      </MemoryRouter>,
    )

    // Grouped Gate header + tier pill + Stage badge
    expect(screen.getByText(/Beast · The Goblin of Restless Desire/)).toBeInTheDocument()
    expect(screen.getByText('MYTHIC')).toBeInTheDocument()
    expect(screen.getByText('MYTHIC · 94/100')).toBeInTheDocument()
    expect(screen.getByText('Stage 2')).toBeInTheDocument()

    // Duplicate Nov 25 entries collapse to 1
    expect(screen.getAllByText('Duplicate Troll reflection from Nov 25.')).toHaveLength(1)

    // Pathway filter: Personal Notes
    fireEvent.click(screen.getByRole('tab', { name: 'Personal Notes' }))
    expect(screen.getByText('Freeform personal note without a gate.')).toBeInTheDocument()
    expect(screen.queryByText(/The Goblin of Restless Desire/)).not.toBeInTheDocument()

    // Pathway filter: Beast
    fireEvent.click(screen.getByRole('tab', { name: 'Beast' }))
    expect(screen.getByText(/Beast · The Goblin of Restless Desire/)).toBeInTheDocument()
    expect(screen.queryByText('Freeform personal note without a gate.')).not.toBeInTheDocument()
  })
})
