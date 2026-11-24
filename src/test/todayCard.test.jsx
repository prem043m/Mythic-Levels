import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TodayCard } from '@/components/TodayCard'
import { ProgressStrip } from '@/components/ProgressStrip'
import { WorldHeader } from '@/components/WorldHeader'
import Dashboard from '@/pages/Dashboard'
import { useGameStore } from '@/store/useGameStore'
import { selectToday } from '@/selectors/today'
import { ROUTES } from '@/config/routes'
import {
  createStageFixture,
  createScaffoldStageFixture,
  createReEntryFixture,
  createReviseFixture,
  createRitualFixture,
  createTomorrowFixture,
  createNextGateFixture,
  createLockedFixture,
  createErrorFixture,
  createLoadingFixture,
} from '@/test/todayFixtures'

function renderWithRouter(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('TodayCard component', () => {
  it('renders stage kind with Stage chip, minutes, stage day, and Begin quest button', () => {
    const { game, dateKey } = createStageFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByText('Your next step')).toBeInTheDocument()
    expect(screen.queryByText(/Today’s Quest|Today's Quest/i)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(vm.title)
    expect(screen.getByText('Stage')).toBeInTheDocument()
    expect(screen.getByText(/Stage Day 1/)).toBeInTheDocument()
    expect(screen.getByText(/~10 min/)).toBeInTheDocument()

    const action = screen.getByRole('link', { name: /Begin quest/i })
    expect(action).toBeInTheDocument()
    expect(action).toHaveAttribute('href', '/gate/beast-01')
  })

  it('renders scaffolded stage kind with Gentle chip and Begin lighter step button', () => {
    const { game, dateKey } = createScaffoldStageFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(vm.title)
    expect(screen.getByText('Gentle')).toBeInTheDocument()

    const action = screen.getByRole('link', { name: /Begin lighter step/i })
    expect(action).toBeInTheDocument()
    expect(action).toHaveAttribute('href', '/gate/beast-01')
  })

  it('renders re-entry kind with Re-entry chip and Start small button', () => {
    const { game, dateKey } = createReEntryFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByText('Re-entry')).toBeInTheDocument()
    const action = screen.getByRole('link', { name: /Start small/i })
    expect(action).toBeInTheDocument()
    expect(action).toHaveAttribute('href', '/gate/beast-01')
  })

  it('renders revise kind with Revise chip and Revisit button', () => {
    const { game, dateKey } = createReviseFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByText('Revise')).toBeInTheDocument()
    const action = screen.getByRole('link', { name: /Revisit/i })
    expect(action).toBeInTheDocument()
    expect(action).toHaveAttribute('href', '/gate/beast-01')
  })

  it('renders ritual kind with Ritual chip and Begin ritual button', () => {
    const { game, dateKey } = createRitualFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByText('Ritual')).toBeInTheDocument()
    const action = screen.getByRole('link', { name: /Begin ritual/i })
    expect(action).toBeInTheDocument()
    expect(action).toHaveAttribute('href', '/ritual/beast-01')
  })

  it('renders done-today state with Done for today chip and Open Journal secondary link', () => {
    const { game, dateKey } = createTomorrowFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByText('Done for today')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/Rest, then continue tomorrow/i)
    const journalLink = screen.getByRole('link', { name: /Open Journal/i })
    expect(journalLink).toBeInTheDocument()
    expect(journalLink).toHaveAttribute('href', '/journal')
  })

  it('renders gate-complete state with Gate complete chip and Begin next Gate button', () => {
    const { game, dateKey } = createNextGateFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByText('Gate complete')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/Begin your next Gate/i)
    const nextGateAction = screen.getByRole('link', { name: /Begin next Gate/i })
    expect(nextGateAction).toBeInTheDocument()
    expect(nextGateAction).toHaveAttribute('href', '/journey')
  })

  it('renders loading state as a skeleton of the same size with no action buttons', () => {
    const { storeState, dateKey } = createLoadingFixture()
    const vm = selectToday(storeState, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    const card = screen.getByLabelText(/Loading today’s quest/i)
    expect(card).toBeInTheDocument()
    expect(card).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('renders error state with message and triggers onRetry callback when clicking Try again', () => {
    const { storeState, dateKey } = createErrorFixture()
    const vm = selectToday(storeState, dateKey)
    const onRetry = vi.fn()

    renderWithRouter(<TodayCard viewModel={vm} onRetry={onRetry} />)

    expect(screen.getByText('Error')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Corrupt storage record')

    const retryBtn = screen.getByRole('button', { name: /Try again/i })
    expect(retryBtn).toBeInTheDocument()
    fireEvent.click(retryBtn)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders locked state without a link when /review route does not exist in routes.js', () => {
    const { storeState, dateKey } = createLockedFixture()
    const vm = selectToday(storeState, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    expect(screen.getByText('Locked')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Progression locked')
    expect(screen.getByText(/temporarily locked pending review/i)).toBeInTheDocument()
    // ROUTES does not contain /review, so no link must be rendered
    expect(screen.queryByRole('link', { name: /Review/i })).not.toBeInTheDocument()
  })

  it('renders locked state with a Review link when /review route exists in routes.js', () => {
    const { storeState, dateKey } = createLockedFixture()
    const vm = selectToday(storeState, dateKey)

    // Temporarily define ROUTES.review
    ROUTES.review = '/review'
    try {
      renderWithRouter(<TodayCard viewModel={vm} />)
      const reviewLink = screen.getByRole('link', { name: /Review/i })
      expect(reviewLink).toBeInTheDocument()
      expect(reviewLink).toHaveAttribute('href', '/review')
    } finally {
      delete ROUTES.review
    }
  })

  it('toggles "Why this?" disclosure to reveal the reason', () => {
    const { game, dateKey } = createStageFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

    const whyButton = screen.getByRole('button', { name: /Why this\?/i })
    expect(whyButton).toBeInTheDocument()
    expect(whyButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('today-why-reason')).not.toBeInTheDocument()

    fireEvent.click(whyButton)
    expect(whyButton).toHaveAttribute('aria-expanded', 'true')
    const reasonEl = screen.getByTestId('today-why-reason')
    expect(reasonEl).toHaveTextContent(vm.reason)

    fireEvent.click(whyButton)
    expect(whyButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('today-why-reason')).not.toBeInTheDocument()
  })
})

describe('ProgressStrip component', () => {
  it('renders separate Character Level XP and Gate Mastery meters, and quiet streak', () => {
    const progress = {
      characterLevel: 4,
      xpIntoLevel: 120,
      xpForLevel: 314,
      gateMastery: 0.65,
      streak: 7,
    }

    renderWithRouter(<ProgressStrip progress={progress} arcanaId="beast" />)

    expect(screen.getByText('Character Lv 4')).toBeInTheDocument()
    expect(screen.getByText('120 / 314 XP')).toBeInTheDocument()
    const xpMeter = screen.getByRole('progressbar', { name: /Character Level 4 XP/i })
    expect(xpMeter).toHaveAttribute('aria-valuenow', '120')
    expect(xpMeter).toHaveAttribute('aria-valuemax', '314')

    expect(screen.getByText('Gate mastery')).toBeInTheDocument()
    expect(screen.getByText('65%')).toBeInTheDocument()
    const masteryMeter = screen.getByRole('progressbar', { name: /Gate mastery/i })
    expect(masteryMeter).toHaveAttribute('aria-valuenow', '65')
    expect(masteryMeter).toHaveAttribute('aria-valuemax', '100')

    expect(screen.getByText('Streak')).toBeInTheDocument()
    expect(screen.getByLabelText(/Current streak: 7/i)).toHaveTextContent('7')
  })
})

describe('WorldHeader component', () => {
  it('renders Arcana name, Gate name, Gate index, and collapsed About this Gate lore disclosure', () => {
    const fakeGate = {
      id: 'beast-01',
      name: 'The Gremlin of Flickering Thoughts',
      gateNumber: 1,
      arcana: 'beast',
      lore: 'In the undergrowth of early attention, flickering thoughts dart like gremlins.',
    }

    renderWithRouter(<WorldHeader gate={fakeGate} />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The Gremlin of Flickering Thoughts')
    expect(screen.getByText(/Beast · Gate 1/i)).toBeInTheDocument()

    const loreBtn = screen.getByRole('button', { name: /About this Gate/i })
    expect(loreBtn).toBeInTheDocument()
    expect(loreBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('gate-lore-disclosure')).not.toBeInTheDocument()

    fireEvent.click(loreBtn)
    expect(loreBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('gate-lore-disclosure')).toHaveTextContent(fakeGate.lore)

    fireEvent.click(loreBtn)
    expect(loreBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('gate-lore-disclosure')).not.toBeInTheDocument()
  })
})

describe('Dashboard integration and single primary action', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'))
    useGameStore.setState({ game: null, status: 'ready' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders WorldHeader, TodayCard, ProgressStrip and exactly ONE primary action', () => {
    const { game } = createStageFixture()
    useGameStore.setState({ game, status: 'ready' })

    const { container } = renderWithRouter(<Dashboard />)

    // WorldHeader
    expect(screen.getByRole('heading', { level: 1, name: /The Gremlin of Flickering Thoughts/i })).toBeInTheDocument()

    // TodayCard
    expect(screen.getByText('Your next step')).toBeInTheDocument()
    expect(screen.queryByText(/Today’s Quest|Today's Quest/i)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: /Day 1:/i })).toBeInTheDocument()

    // Exactly ONE primary action button exists on screen (outline buttons are secondary)
    const primaryActions = Array.from(container.querySelectorAll('.mythic-button:not(.mythic-button-outline)'))
    expect(primaryActions.length).toBe(1)
    expect(primaryActions[0]).toHaveTextContent(/Begin quest/i)

    // CurrentJourneyPanel is removed
    expect(screen.queryByText(/Your current journey/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Next valid activity/i)).not.toBeInTheDocument()

    // DailyQuestPreview remains below as secondary, with its copy untouched
    expect(screen.getByText('Today’s practice')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /The daily observance/i })).toBeInTheDocument()
  })

  it('renders TodayCard for done-today state as well', () => {
    const { game } = createTomorrowFixture()
    useGameStore.setState({ game, status: 'ready' })

    renderWithRouter(<Dashboard />)

    expect(screen.getByRole('heading', { level: 2, name: /Rest, then continue tomorrow/i })).toBeInTheDocument()
    expect(screen.getByText('Done for today')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open Journal/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /The daily observance/i })).toBeInTheDocument()
  })
})
