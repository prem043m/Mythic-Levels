import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TodayCard } from '@/components/TodayCard'
import { ProgressStrip } from '@/components/ProgressStrip'
import Dashboard from '@/pages/Dashboard'
import { useGameStore } from '@/store/useGameStore'
import { selectToday } from '@/selectors/today'
import {
  createStageFixture,
  createScaffoldStageFixture,
  createReEntryFixture,
  createReviseFixture,
  createRitualFixture,
  createTomorrowFixture,
} from '@/test/todayFixtures'

function renderWithRouter(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('TodayCard component', () => {
  it('renders stage kind with Stage chip, minutes, stage day, and Begin quest button', () => {
    const { game, dateKey } = createStageFixture()
    const vm = selectToday(game, dateKey)

    renderWithRouter(<TodayCard viewModel={vm} />)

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

  it('does not render when viewModel state is not ready', () => {
    const notReadyVm = {
      state: 'done-today',
      kind: 'tomorrow',
      progress: { characterLevel: 1, xpIntoLevel: 0, xpForLevel: 200, gateMastery: null, streak: 0 },
    }
    const { container } = renderWithRouter(<TodayCard viewModel={notReadyVm} />)
    expect(container.firstChild).toBeNull()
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

describe('Dashboard integration for TodayCard', () => {
  beforeEach(() => {
    useGameStore.setState({ game: null })
  })

  it('renders TodayCard and ProgressStrip when state is ready', () => {
    const { game } = createStageFixture()
    useGameStore.setState({ game })

    renderWithRouter(<Dashboard />)

    expect(screen.getByRole('heading', { name: /Day 1:/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Begin quest/i })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: /Character Level/i })).toBeInTheDocument()
    // Old grid still rendered as well
    expect(screen.getByRole('heading', { name: /The daily observance/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /The Gremlin of Flickering Thoughts/i })).toBeInTheDocument()
  })

  it('does not render TodayCard for non-ready states, keeping the existing lower grid', () => {
    const { game } = createTomorrowFixture()
    useGameStore.setState({ game })

    renderWithRouter(<Dashboard />)

    // TodayCard should NOT be rendered
    expect(screen.queryByRole('link', { name: /Begin quest/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Begin lighter step/i })).not.toBeInTheDocument()

    // Existing lower grid MUST still be rendered
    expect(screen.getByRole('heading', { name: /The daily observance/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /The Gremlin of Flickering Thoughts/i })).toBeInTheDocument()
  })
})
