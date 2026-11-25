import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import axe from 'axe-core'
import Dashboard from '@/pages/Dashboard'
import { useGameStore } from '@/store/useGameStore'
import { resetLastDisplayedProgress } from '@/utils/dashboardSession'
import {
  createFirstTimeUserFixture,
  createStageFixture,
  createScaffoldStageFixture,
  createReEntryFixture,
  createReviseFixture,
  createRitualFixture,
  createTomorrowFixture,
  createNextGateFixture,
  createLoadingFixture,
  createErrorFixture,
  createLockedFixture,
} from '@/test/todayFixtures'

function renderWithRouter(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

const BANNED_PATTERNS = [
  /\blost\b/i,
  /\bmissed\b/i,
  /don't break/i,
  /streak will/i,
  /expires in/i,
  /time left/i,
  /countdown/i,
  /\bshame\b/i,
  /\bfailure\b/i,
  /\bpunish\b/i,
  /\bguilt\b/i,
]

describe('Dashboard Accessibility & Copy Audit (B1 slice 6)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'))
    resetLastDisplayedProgress()
    useGameStore.setState({
      game: null,
      status: 'ready',
      loadError: null,
      locked: false,
      lastResult: null,
      lastCompletion: null,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('axe-core accessibility checks across all states', () => {
    const states = [
      { name: 'ready (stage)', fixture: createStageFixture() },
      { name: 'ready (scaffold)', fixture: createScaffoldStageFixture() },
      { name: 'ready (re-entry)', fixture: createReEntryFixture() },
      { name: 'ready (revise)', fixture: createReviseFixture() },
      { name: 'ready (ritual)', fixture: createRitualFixture() },
      { name: 'done-today', fixture: createTomorrowFixture() },
      { name: 'gate-complete', fixture: createNextGateFixture() },
      { name: 'loading', fixture: createLoadingFixture() },
      { name: 'error', fixture: createErrorFixture() },
      { name: 'locked', fixture: createLockedFixture() },
    ]

    for (const { name, fixture } of states) {
      it(`passes axe accessibility rules in state: ${name}`, async () => {
        useGameStore.setState({
          game: null,
          status: 'ready',
          loadError: null,
          locked: false,
          lastResult: null,
          lastCompletion: null,
          ...(fixture.storeState || (fixture.game ? { game: fixture.game } : {})),
        })

        const { container } = renderWithRouter(<Dashboard />)

        // Run axe with color-contrast disabled (handled by arcanaAtmosphere.test.jsx)
        const results = await axe.run(container, {
          rules: {
            'color-contrast': { enabled: false },
          },
        })

        expect(
          results.violations,
          `Accessibility violations in state ${name}: ${JSON.stringify(results.violations, null, 2)}`,
        ).toEqual([])
      }, 15000)
    }
  })

  describe('Keyboard navigation and focus order', () => {
    it('tabs through dashboard in strict order: primary action, "Why this?", then the rest', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const { game } = createStageFixture()
      useGameStore.setState({
        game,
        status: 'ready',
        loadError: null,
        locked: false,
        lastResult: null,
        lastCompletion: null,
      })

      renderWithRouter(<Dashboard />)

      const primaryAction = screen.getByRole('link', { name: /Begin quest/i })
      const whyButton = screen.getByRole('button', { name: /Why this\?/i })
      const aboutGateButton = screen.getByRole('button', { name: /About this Gate/i })

      expect(primaryAction).toBeInTheDocument()
      expect(whyButton).toBeInTheDocument()
      expect(aboutGateButton).toBeInTheDocument()

      // Tab 1: Primary action receives focus first after the header
      await user.tab()
      expect(document.activeElement).toBe(primaryAction)

      // Tab 2: "Why this?" button receives focus next
      await user.tab()
      expect(document.activeElement).toBe(whyButton)

      // Tab 3: Subsequent elements receive focus (About this Gate)
      await user.tab()
      expect(document.activeElement).toBe(aboutGateButton)
    })
  })

  describe('Headings, landmarks, progressbars, and focus-visible styles', () => {
    it('has exactly one h1, card has h2, and uses proper landmark roles', () => {
      const { game } = createStageFixture()
      useGameStore.setState({
        game,
        status: 'ready',
        loadError: null,
        locked: false,
        lastResult: null,
        lastCompletion: null,
      })

      renderWithRouter(<Dashboard />)

      // Exactly one h1 for the page
      const h1Headings = screen.getAllByRole('heading', { level: 1 })
      expect(h1Headings).toHaveLength(1)
      expect(h1Headings[0]).toHaveTextContent('The World Chamber')

      // Today Card has h2
      const h2Headings = screen.getAllByRole('heading', { level: 2 })
      expect(h2Headings.length).toBeGreaterThanOrEqual(1)
      const cardTitle = document.getElementById('today-card-title')
      expect(cardTitle).not.toBeNull()
      expect(cardTitle.tagName).toBe('H2')

      // Landmarks: banner header and main content
      expect(screen.getByRole('banner')).toBeInTheDocument()
      expect(screen.getByRole('main')).toBeInTheDocument()
    })

    it('exposes valid progressbar attributes on ProgressStrip', () => {
      const { game } = createStageFixture()
      useGameStore.setState({
        game,
        status: 'ready',
        loadError: null,
        locked: false,
        lastResult: null,
        lastCompletion: null,
      })

      renderWithRouter(<Dashboard />)

      const xpMeter = screen.getByRole('progressbar', { name: /Character Level 1 XP/i })
      expect(xpMeter).toHaveAttribute('aria-valuenow')
      expect(xpMeter).toHaveAttribute('aria-valuemin', '0')
      expect(xpMeter).toHaveAttribute('aria-valuemax')

      const masteryMeter = screen.getByRole('progressbar', { name: /Gate mastery/i })
      expect(masteryMeter).toHaveAttribute('aria-valuenow')
      expect(masteryMeter).toHaveAttribute('aria-valuemin', '0')
      expect(masteryMeter).toHaveAttribute('aria-valuemax', '100')
    })

    it('applies focus-visible styles to interactive controls', () => {
      const { game } = createStageFixture()
      useGameStore.setState({
        game,
        status: 'ready',
        loadError: null,
        locked: false,
        lastResult: null,
        lastCompletion: null,
      })

      renderWithRouter(<Dashboard />)

      const primaryAction = screen.getByRole('link', { name: /Begin quest/i })
      expect(primaryAction.className).toContain('focus-visible:ring-2')

      const whyButton = screen.getByRole('button', { name: /Why this\?/i })
      expect(whyButton.className).toContain('focus-visible:ring-2')

      const aboutGateButton = screen.getByRole('button', { name: /About this Gate/i })
      expect(aboutGateButton.className).toContain('focus-visible:ring-2')
    })
  })

  describe('Copy audit across all rendered states', () => {
    const states = [
      { name: 'first-time user', fixture: createFirstTimeUserFixture() },
      { name: 'ready (stage)', fixture: createStageFixture() },
      { name: 'ready (scaffold)', fixture: createScaffoldStageFixture() },
      { name: 'ready (re-entry)', fixture: createReEntryFixture() },
      { name: 'ready (revise)', fixture: createReviseFixture() },
      { name: 'ready (ritual)', fixture: createRitualFixture() },
      { name: 'done-today', fixture: createTomorrowFixture() },
      { name: 'gate-complete', fixture: createNextGateFixture() },
      { name: 'loading', fixture: createLoadingFixture() },
      { name: 'error', fixture: createErrorFixture() },
      { name: 'locked', fixture: createLockedFixture() },
    ]

    for (const { name, fixture } of states) {
      it(`contains no banned or shame copy in state: ${name}`, () => {
        useGameStore.setState({
          game: null,
          status: 'ready',
          loadError: null,
          locked: false,
          lastResult: null,
          lastCompletion: null,
          ...(fixture.storeState || (fixture.game ? { game: fixture.game } : {})),
        })

        const { container } = renderWithRouter(<Dashboard />)

        // Collect visible strings from the living dashboard components:
        // TodayCard, ProgressStrip, WorldHeader, and Introduction banner
        const todayWrap = container.querySelector('.chamber-today-wrap')
        const worldHeader = container.querySelector('.world-header')
        const intro = container.querySelector('.chamber-introduction')

        const componentsText = [
          todayWrap?.textContent || '',
          worldHeader?.textContent || '',
          intro?.textContent || '',
        ].join(' ')

        for (const pattern of BANNED_PATTERNS) {
          expect(
            pattern.test(componentsText),
            `Banned phrase pattern ${pattern} found in dashboard components text for state ${name}:\n"${componentsText}"`,
          ).toBe(false)
        }
      })
    }
  })
})
