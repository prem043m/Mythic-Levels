import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Dashboard from '@/pages/Dashboard'
import { resetLastDisplayedProgress } from '@/utils/dashboardSession'
import { ProgressStrip } from '@/components/ProgressStrip'
import { useGameStore, toCompletionSummary } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'

const STUDY_SUBMISSION = {
  situation: 'Yesterday at my desk during a study session.',
  action: 'I turned off notifications and worked on my thesis chapter for forty minutes.',
  difficulty: 'I was distracted by my phone because studying felt hard.',
  outcome: 'I finished two pages and my attention held most of the time.',
  reflection: 'I learned that putting the phone away helped me focus.',
}

function renderWithRouter(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('Completion Transition (B1 slice 5)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'))
    resetLastDisplayedProgress()
    useGameStore.setState({
      game: createInitialState({ name: 'Aria' }),
      status: 'ready',
      lastResult: null,
      lastCompletion: null,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('toCompletionSummary pure helper', () => {
    it('builds summary strictly from engine result fields with no recomputations', () => {
      const engineRes = {
        rewards: { xp: 28, cp: 10, ap: 4 },
        streak: { kind: 'started', streak: 1 },
        mastery: 0.14,
        ascension: false,
        sealed: false,
        unlockedGate: false,
      }

      const summary = toCompletionSummary(engineRes)
      expect(summary).toEqual({
        xp: 28,
        streak: 1,
        mastery: 0.14,
        ascension: false,
        sealed: false,
        unlockedGate: false,
        text: 'Quest complete: +28 XP, streak 1.',
      })
    })

    it('formats Gate ascension and sealed stage appropriately', () => {
      const ascensionRes = {
        rewards: { xp: 40 },
        streak: { streak: 5 },
        mastery: 1.0,
        ascension: true,
        sealed: false,
      }
      expect(toCompletionSummary(ascensionRes).text).toBe('Quest complete: +40 XP, Gate completed, streak 5.')

      const sealedRes = {
        rewards: {},
        streak: { streak: 2 },
        mastery: 0.8,
        ascension: false,
        sealed: true,
      }
      expect(toCompletionSummary(sealedRes).text).toBe('Quest complete: Stage sealed, streak 2.')
    })

    it('handles empty results and returns null for falsy input', () => {
      expect(toCompletionSummary(null)).toBeNull()
      expect(toCompletionSummary({}).text).toBe('Quest complete.')
    })
  })

  describe('useGameStore completion lifecycle', () => {
    it('sets lastCompletion when complete() succeeds', () => {
      const store = useGameStore.getState()
      const res = store.complete('beast-01', 'beast-01-day-1', {
        submission: STUDY_SUBMISSION,
      }, 10)

      expect(res.ok).toBe(true)
      const current = useGameStore.getState()
      expect(current.lastResult).toBe(res)
      expect(current.lastCompletion).not.toBeNull()
      expect(current.lastCompletion.xp).toBe(res.rewards.xp)
      expect(current.lastCompletion.text).toContain('Quest complete:')
    })

    it('consumes completion once via consumeCompletion()', () => {
      useGameStore.setState({
        lastCompletion: {
          xp: 28,
          streak: 1,
          mastery: 0.14,
          ascension: false,
          sealed: false,
          unlockedGate: false,
          text: 'Quest complete: +28 XP, streak 1.',
        },
      })

      const consumed = useGameStore.getState().consumeCompletion()
      expect(consumed).not.toBeNull()
      expect(consumed.xp).toBe(28)
      expect(useGameStore.getState().lastCompletion).toBeNull()

      // Second consumption returns null
      expect(useGameStore.getState().consumeCompletion()).toBeNull()
    })

    it('is not persisted to storage and is null on store reload', () => {
      useGameStore.setState({
        lastCompletion: {
          xp: 28,
          streak: 1,
          text: 'Quest complete: +28 XP.',
        },
      })

      // Commit a state change to trigger storage.save
      const game = useGameStore.getState().game
      useGameStore.getState().commit(game)

      // Reload from storage
      useGameStore.getState().load()

      // lastCompletion must not be restored from storage
      expect(useGameStore.getState().lastCompletion).toBeNull()
    })
  })

  describe('Dashboard completion announcement and consumption', () => {
    it('renders polite aria-live region with summary and consumes lastCompletion once', () => {
      useGameStore.setState({
        lastCompletion: {
          xp: 28,
          streak: 2,
          mastery: 0.28,
          ascension: false,
          sealed: false,
          unlockedGate: false,
          text: 'Quest complete: +28 XP, streak 2.',
        },
      })

      const { unmount } = renderWithRouter(<Dashboard />)

      const liveRegion = screen.getByTestId('completion-announcement')
      expect(liveRegion).toHaveAttribute('role', 'status')
      expect(liveRegion).toHaveAttribute('aria-live', 'polite')
      expect(liveRegion).toHaveTextContent('Quest complete: +28 XP, streak 2.')

      // Store should have consumed the completion
      expect(useGameStore.getState().lastCompletion).toBeNull()

      unmount()

      // Subsequent mount without new completion must not announce
      renderWithRouter(<Dashboard />)
      expect(screen.getByTestId('completion-announcement')).toHaveTextContent('')
    })

    it('does NOT render Ceremony component on the dashboard', () => {
      useGameStore.setState({
        lastCompletion: {
          xp: 28,
          streak: 1,
          text: 'Quest complete: +28 XP.',
        },
      })

      renderWithRouter(<Dashboard />)

      // Ceremony renders a dialog or overlay with ceremony test-id or class
      expect(screen.queryByTestId('ceremony')).not.toBeInTheDocument()
      expect(document.querySelector('.ceremony-modal')).not.toBeInTheDocument()
      expect(document.querySelector('.ceremony-overlay')).not.toBeInTheDocument()
    })

    it('applies brief atmosphere-shift class on completion and settles', () => {
      useGameStore.setState({
        lastCompletion: {
          xp: 28,
          streak: 1,
          text: 'Quest complete: +28 XP.',
        },
      })

      renderWithRouter(<Dashboard />)

      const atmosphere = screen.getByTestId('arcana-atmosphere')
      expect(atmosphere.className).toContain('atmosphere-shift')

      // Settle atmosphere after 400ms timer
      act(() => {
        vi.advanceTimersByTime(450)
      })

      expect(atmosphere.className).not.toContain('atmosphere-shift')
    })
  })

  describe('Progress meters animation from previous displayed values', () => {
    it('starts ProgressStrip from initialProgress values before updating to current progress', () => {
      const initialProgress = {
        characterLevel: 1,
        xpIntoLevel: 20,
        xpForLevel: 100,
        gateMastery: 0.1,
        streak: 1,
      }

      const currentProgress = {
        characterLevel: 1,
        xpIntoLevel: 48,
        xpForLevel: 100,
        gateMastery: 0.28,
        streak: 2,
      }

      render(
        <ProgressStrip
          progress={currentProgress}
          initialProgress={initialProgress}
        />,
      )

      const xpMeter = screen.getByRole('progressbar', { name: /Character Level 1 XP/i })
      expect(xpMeter).toHaveAttribute('aria-valuenow', '20')

      const masteryMeter = screen.getByRole('progressbar', { name: /Gate mastery/i })
      expect(masteryMeter).toHaveAttribute('aria-valuenow', '10')

      // After requestAnimationFrame / effect ticks, updates to current
      act(() => {
        vi.advanceTimersByTime(50)
      })

      expect(xpMeter).toHaveAttribute('aria-valuenow', '48')
      expect(masteryMeter).toHaveAttribute('aria-valuenow', '28')
    })

    it('passes previously displayed progress to meters when returning to Dashboard after quest completion', () => {
      // 1. First visit to Dashboard: records progress
      const { unmount } = renderWithRouter(<Dashboard />)

      const initialXpMeter = screen.getByRole('progressbar', { name: /Character Level 1 XP/i })
      expect(initialXpMeter).toHaveAttribute('aria-valuenow', '0')

      unmount()

      // 2. Complete a quest in store
      const store = useGameStore.getState()
      store.complete('beast-01', 'beast-01-day-1', {
        submission: STUDY_SUBMISSION,
      }, 10)

      // 3. Re-enter Dashboard: meters start from 0 and transition to new XP
      renderWithRouter(<Dashboard />)

      const xpMeter = screen.getByRole('progressbar', { name: /Character Level 1 XP/i })
      expect(xpMeter).toHaveAttribute('aria-valuenow', '0')

      act(() => {
        vi.advanceTimersByTime(60)
      })

      expect(xpMeter).toHaveAttribute('aria-valuenow', '22')
    })
  })

  describe('prefers-reduced-motion path', () => {
    let originalMatchMedia

    beforeEach(() => {
      originalMatchMedia = window.matchMedia
      window.matchMedia = vi.fn().mockImplementation((query) => ({
        matches: query.includes('prefers-reduced-motion: reduce'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    })

    afterEach(() => {
      window.matchMedia = originalMatchMedia
    })

    it('skips atmosphere-shift class under reduced motion while still announcing text', () => {
      useGameStore.setState({
        lastCompletion: {
          xp: 28,
          streak: 1,
          text: 'Quest complete: +28 XP.',
        },
      })

      renderWithRouter(<Dashboard />)

      const atmosphere = screen.getByTestId('arcana-atmosphere')
      expect(atmosphere.className).not.toContain('atmosphere-shift')

      // Text announcement is still present
      expect(screen.getByTestId('completion-announcement')).toHaveTextContent('Quest complete: +28 XP.')
    })

    it('skips meter transition and starts immediately with current progress under reduced motion', () => {
      const initialProgress = {
        characterLevel: 1,
        xpIntoLevel: 10,
        xpForLevel: 100,
        gateMastery: 0.1,
        streak: 1,
      }

      const currentProgress = {
        characterLevel: 1,
        xpIntoLevel: 38,
        xpForLevel: 100,
        gateMastery: 0.25,
        streak: 2,
      }

      render(
        <ProgressStrip
          progress={currentProgress}
          initialProgress={initialProgress}
        />,
      )

      const xpMeter = screen.getByRole('progressbar', { name: /Character Level 1 XP/i })
      // Starts immediately with currentProgress value
      expect(xpMeter).toHaveAttribute('aria-valuenow', '38')
    })
  })
})
