import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Analytics } from '@/pages/Others'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'

describe('The Records (#/analytics) dynamic ledger & attributes', () => {
  beforeEach(() => {
    localStorage.clear()
    const initial = createInitialState({ name: 'Seeker' })
    initial.player.xp = 128
    initial.player.attributes.awareness = 50
    initial.player.attributes.wisdom = 2
    useGameStore.setState({
      game: initial,
      ledgerHistory: [
        {
          id: 'led-1',
          entryType: 'STAGE_REWARD',
          gateId: 'beast-03',
          questId: 'beast-03-day-2',
          xp: 59,
          tier: 'mythic',
          overallScore: 94,
          checkedBy: 'semantic',
          createdAt: '2026-12-26T10:00:00.000Z',
        },
      ],
    })
  })

  it('renders live player attributes and reward_ledger tier history', () => {
    render(
      <MemoryRouter>
        <Analytics />
      </MemoryRouter>,
    )

    expect(screen.getByText('Trial Performance & Tier History')).toBeInTheDocument()
    expect(screen.getByText('MYTHIC 1')).toBeInTheDocument()
    expect(screen.getByText(/MYTHIC · 94\/100/)).toBeInTheDocument()
    expect(screen.getByText('+59 XP')).toBeInTheDocument()
    expect(screen.getByText('50')).toBeInTheDocument()
  })
})
