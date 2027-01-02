import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Plan from '@/pages/Plan'
import { createInitialState } from '@/services/progression/engine'
import { todayKey } from '@/utils/dates'
import { QUEST_TIMERS_KEY, resolveQuestStatus } from '@/services/quests/questStatus'
import { useGameStore } from '@/store/useGameStore'

describe('questStatus resolver', () => {
  const baseSlot = { id: 'beast-01-day-1', title: 'Day 1 — Recognition', task: 'Observe.', minutes: 15, kind: 'main' }

  it('resolves pending, active, completed, overdue, and failed states', () => {
    expect(resolveQuestStatus(baseSlot, { nowMs: 1000 }).status).toBe('pending')

    const active = resolveQuestStatus(baseSlot, {
      nowMs: 10_000,
      timerState: { startedAt: 5_000, durationMinutes: 10 },
    })
    expect(active.status).toBe('active')
    expect(active.remainingMs).toBe(595_000)

    const atRisk = resolveQuestStatus(baseSlot, {
      nowMs: 500_000,
      timerState: { startedAt: 0, durationMinutes: 10 },
    })
    expect(atRisk.status).toBe('active')
    expect(atRisk.atRisk).toBe(true)

    const overdue = resolveQuestStatus(baseSlot, {
      nowMs: 700_000,
      timerState: { startedAt: 0, durationMinutes: 10 },
    })
    expect(overdue.status).toBe('overdue')
    expect(overdue.overdue).toBe(true)

    // Gate-verified quest ignores localCompleted unless canonical stage is completed
    const blockedManual = resolveQuestStatus(baseSlot, { slotKey: 'morning', localCompleted: true, canonicalCompleted: false })
    expect(blockedManual.status).toBe('pending')

    const completed = resolveQuestStatus(baseSlot, { slotKey: 'morning', canonicalCompleted: true })
    expect(completed.status).toBe('completed')

    const failed = resolveQuestStatus({
      ...baseSlot,
      status: 'failed',
      penalty: { xpLoss: 15, streakImpact: 'Streak at risk', reason: 'Missed window' },
    })
    expect(failed.status).toBe('failed')
    expect(failed.penalty).toMatchObject({ xpLoss: 15, streakImpact: 'Streak at risk' })
  })
})

describe('Daily Quests UI', () => {
  beforeEach(() => {
    const game = createInitialState({ name: 'Quest UI Test' })
    useGameStore.setState({
      game,
      auth: null,
      savePlan: vi.fn(),
      refreshCommitmentState: vi.fn().mockResolvedValue({ status: 'loaded', queue: [] }),
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders read-mode quest cards by default, blocks manual completion on Morning Main Quest, and auto-syncs from Gate stage', () => {
    render(<Plan />)

    expect(screen.getByText('0 / 3 Quests Complete')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Start Quest' })).toHaveLength(3)
    // Only Afternoon & Evening have manual Complete Quest buttons (Morning is Gate-verified)
    expect(screen.getAllByRole('button', { name: 'Complete Quest' })).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Open Stage →' })).toHaveAttribute('href', '#/gate/beast-01')
    expect(screen.getByText('Auto-completes when Stage is accepted')).toBeInTheDocument()

    // Edit inputs are hidden until Edit is clicked
    const editBtn = screen.getByRole('button', { name: 'Edit Morning quest' })
    expect(editBtn).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(editBtn)
    expect(editBtn).toHaveAttribute('aria-expanded', 'true')

    // Start Morning & Complete Afternoon side quest manually
    fireEvent.click(screen.getAllByRole('button', { name: 'Start Quest' })[0])
    expect(screen.getByText(/ACTIVE/)).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Complete Quest' })[0])
    expect(screen.getByText('1 / 3 Quests Complete')).toBeInTheDocument()

    // Passing Gate stage auto-marks Morning Main Quest complete
    const nextGame = structuredClone(useGameStore.getState().game)
    nextGame.progress.gates['beast-01'].days[1] = {
      completedAt: new Date().toISOString(),
      completedDate: todayKey(),
    }
    useGameStore.setState({ game: nextGame })
    cleanup()
    render(<Plan />)
    expect(screen.getByText('1 / 3 Quests Complete')).toBeInTheDocument()
    expect(screen.getByText(/COMPLETED/)).toBeInTheDocument()

    // Tomorrow drawer is collapsed by default and opens on click
    const tomorrowBtn = screen.getByRole('button', { name: /Plan Tomorrow/ })
    expect(tomorrowBtn).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(tomorrowBtn)
    expect(tomorrowBtn).toHaveAttribute('aria-expanded', 'true')
  })

  it('persists active timers across remount on the same dateKey and discards yesterday timers', () => {
    window.localStorage.clear()
    const { unmount } = render(<Plan />)

    fireEvent.click(screen.getAllByRole('button', { name: 'Start Quest' })[0])
    const saved = JSON.parse(window.localStorage.getItem(QUEST_TIMERS_KEY))
    expect(saved.morning).toBeTruthy()
    expect(saved.morning.dateKey).toBe(todayKey())

    // Remount on same dateKey preserves active timer
    unmount()
    render(<Plan />)
    expect(screen.getByText(/ACTIVE/)).toBeInTheDocument()

    // Yesterday's dateKey is discarded on mount
    cleanup()
    window.localStorage.setItem(QUEST_TIMERS_KEY, JSON.stringify({
      morning: { startedAt: Date.now() - 60_000, durationMinutes: 15, dateKey: '2000-01-01' },
    }))
    render(<Plan />)
    expect(screen.queryByText(/ACTIVE/)).not.toBeInTheDocument()
    expect(window.localStorage.getItem(QUEST_TIMERS_KEY)).toBeNull()
  })

  it('tags Morning as Core Gate and Afternoon/Evening side quests as For your path with whyThisQuest', () => {
    const initial = createInitialState({
      name: 'Seeker',
      shadow: 'Distraction',
      primaryGoal: 'Deep Work',
      focusAreas: ['focus', 'discipline'],
      peakHour: 'Dawn',
    })
    useGameStore.setState({ game: initial })

    render(<Plan />)

    expect(screen.getAllByText('Core Gate').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('For your path').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText(/Tailored to Shadow: Distraction · Goal: Deep Work/i).length).toBeGreaterThanOrEqual(2)
  })

  it('PROOF[P-QUEST-05] Plan derives server countdown from startedAt/deadlineAt, ignores localStorage when serverProgression is on, and shows calm overdue copy', () => {
    window.localStorage.clear()
    const today = todayKey()
    const now = Date.now()
    const game = createInitialState({ name: 'Server Quest Seeker' })
    game.progress.dailyQuests = {
      [today]: {
        afternoon: {
          questId: 'side-afternoon',
          slot: 'afternoon',
          kind: 'secondary',
          title: 'Afternoon Practice',
          task: 'Hold focus.',
          dateKey: today,
          status: 'active',
          durationMinutes: 10,
          minDurationSeconds: 480,
          startedAt: new Date(now - 120_000).toISOString(),
          deadlineAt: new Date(now + 480_000).toISOString(),
          rewardPendingApproval: true,
        },
        evening: {
          questId: 'side-evening',
          slot: 'evening',
          kind: 'reflection',
          title: 'Evening Reflection',
          task: 'Write honestly.',
          dateKey: today,
          status: 'active',
          durationMinutes: 5,
          minDurationSeconds: 240,
          startedAt: new Date(now - 600_000).toISOString(),
          deadlineAt: new Date(now - 60_000).toISOString(),
          rewardPendingApproval: true,
        },
      },
    }

    useGameStore.setState({
      game,
      auth: { token: 'tok', username: 'seeker' },
      serverProgression: true,
      refreshServerProgression: vi.fn().mockResolvedValue({ ok: true, serverProgression: true }),
      lapsedQuests: [],
    })

    render(<Plan />)

    expect(screen.getByText(/ACTIVE/)).toBeInTheDocument()
    expect(screen.getByText(/OVERDUE/)).toBeInTheDocument()
    expect(screen.getByText(/The planned window has passed\. Take the time you need — there is no penalty\./)).toBeInTheDocument()
    expect(screen.getAllByText('No XP reward yet (awaiting approval)').length).toBeGreaterThanOrEqual(2)
    // Negative control: localStorage timers were never consulted or written
    expect(window.localStorage.getItem(QUEST_TIMERS_KEY)).toBeNull()
  })
})
