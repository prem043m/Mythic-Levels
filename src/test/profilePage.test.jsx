import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Profile } from '@/pages/Others'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'
import { ACHIEVEMENTS } from '@/data/achievements'

describe('Profile page (#/profile)', () => {
  beforeEach(() => {
    localStorage.clear()
    const initial = createInitialState({
      name: 'Prem',
      avatar: 'lantern',
      difficulty: 'austere',
      dailyDuration: 25,
      primaryGoal: 'Build steady focus',
    })
    initial.player.xp = 300
    initial.player.achievements = ['first-flame', 'gremlin-mastered']
    initial.player.titles = ['The Awakening', 'The Human', 'The Attentive']
    initial.player.title = 'The Human'
    useGameStore.setState({ game: initial, serverProgression: false })
  })

  it('renders hero stats, editable name/goal, title pills, achievement filters, and settings link without duplicate save buttons', () => {
    render(
      <MemoryRouter>
        <Profile />
      </MemoryRouter>,
    )

    // Hero stats strip
    expect(screen.getByText(/Level \d+/i)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`2 / ${ACHIEVEMENTS.length} Achievements`))).toBeInTheDocument()
    expect(screen.getByText(/3 Titles Earned/i)).toBeInTheDocument()

    // Inline Edit updates name and goal
    fireEvent.click(screen.getByRole('button', { name: /^Edit$/i }))
    fireEvent.change(screen.getByLabelText(/Seeker name/i), { target: { value: 'Aurelius' } })
    fireEvent.change(screen.getByLabelText(/^Goal$/i), { target: { value: 'Master attention' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Aurelius')
    expect(screen.getByText(/Master attention/i)).toBeInTheDocument()

    // Titles rendered as pills with active rank highlighted
    expect(screen.getByText('The Awakening')).toBeInTheDocument()
    expect(screen.getByText('The Human')).toBeInTheDocument()

    // Achievement filter pills: All / Earned / Locked
    const lockedCount = ACHIEVEMENTS.length - 2
    fireEvent.click(screen.getByRole('button', { name: /^Earned \(2\)$/i }))
    expect(screen.getByText('First Flame')).toBeInTheDocument()
    expect(screen.queryByText('Silent Hour')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Locked \\(${lockedCount}\\)$`, 'i') }))
    expect(screen.getByText('Silent Hour')).toBeInTheDocument()
    expect(screen.queryByText('First Flame')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^All$/i }))
    expect(screen.getByText('First Flame')).toBeInTheDocument()
    expect(screen.getByText('Silent Hour')).toBeInTheDocument()

    // Duplicate save actions removed; Settings footer link present
    expect(screen.queryByRole('button', { name: /Export save/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Erase all progress/i })).not.toBeInTheDocument()
    const settingsLink = screen.getByRole('link', { name: /Manage save, sync & invitations in Settings/i })
    expect(settingsLink).toHaveAttribute('href', '/settings')
  })
})
