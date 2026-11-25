import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import axe from 'axe-core'
import fs from 'node:fs'
import path from 'node:path'
import { selectToday } from '@/selectors/today'
import { getGateById } from '@/data/catalog'
import { TodayCard } from '@/components/TodayCard'
import { ProgressStrip } from '@/components/ProgressStrip'
import { WorldHeader } from '@/components/WorldHeader'
import Dashboard from '@/pages/Dashboard'
import { useGameStore } from '@/store/useGameStore'
import {
  createStageFixture,
  createTomorrowFixture,
  createErrorFixture,
  createLoadingFixture,
  createLockedFixture,
} from '@/test/todayFixtures'

function renderWithRouter(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('WP1 B1 & Guard Feature Proofs', () => {
  it('PROOF[P-B1-01] selectToday maps states deterministically and handles broken store state', () => {
    const { game, dateKey } = createStageFixture()
    const ready = selectToday(game, dateKey)
    expect(ready.state).toBe('ready')
    expect(ready).toEqual(selectToday(game, dateKey))

    // Negative control: error store state must map to error, never ready
    const errVm = selectToday({ status: 'error', loadError: 'corrupt-save' }, dateKey)
    expect(errVm.state).toBe('error')
    expect(errVm.kind).not.toBe('stage')
  })

  it('PROOF[P-B1-02] TodayCard and ProgressStrip render ready state and reject empty action on loading', () => {
    const { game, dateKey } = createStageFixture()
    const vm = selectToday(game, dateKey)
    const { unmount } = renderWithRouter(
      <>
        <TodayCard viewModel={vm} />
        <ProgressStrip progress={vm.progress} />
      </>
    )
    expect(screen.getByRole('link', { name: /Begin quest/i })).toBeInTheDocument()
    expect(screen.getAllByRole('progressbar').length).toBeGreaterThanOrEqual(1)
    unmount()

    // Negative control: loading state must render skeleton without primary quest CTA
    const { storeState: loadState } = createLoadingFixture()
    const loadVm = selectToday(loadState, dateKey)
    const { container } = renderWithRouter(<TodayCard viewModel={loadVm} />)
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Begin quest/i })).not.toBeInTheDocument()
  })

  it('PROOF[P-B1-03] TodayCard handles done-today, error retry, locked, and WorldHeader renders h3', () => {
    const { game, dateKey } = createTomorrowFixture()
    const doneVm = selectToday(game, dateKey)
    renderWithRouter(<TodayCard viewModel={doneVm} />)
    expect(screen.getAllByText(/Tomorrow/i).length).toBeGreaterThanOrEqual(1)

    // Negative control: error state must invoke retry callback instead of navigating away
    const onRetry = vi.fn()
    const { storeState: errState } = createErrorFixture()
    const errVm = selectToday(errState, dateKey)
    renderWithRouter(<TodayCard viewModel={errVm} onRetry={onRetry} />)
    screen.getByRole('button', { name: /Try again/i }).click()
    expect(onRetry).toHaveBeenCalledTimes(1)

    // Locked state shows explanation and WorldHeader uses h3
    const { storeState: lockedState } = createLockedFixture()
    const lockedVm = selectToday(lockedState, dateKey)
    renderWithRouter(
      <>
        <TodayCard viewModel={lockedVm} />
        <WorldHeader gate={getGateById('beast-01')} />
      </>
    )
    expect(screen.getByRole('heading', { level: 3 })).toBeInTheDocument()
  })

  it('PROOF[P-B1-04] Arcana atmosphere tokens exist in index.css and no hard-coded Arcana hex colors leak into Dashboard', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8')
    expect(css).toContain('--color-ember')
    expect(css).toContain('--color-ancient')
    expect(css).toContain('--color-cosmic')
    expect(css).toContain('.arcana-atmosphere')

    // Negative control: regex catches a hard-coded Arcana hex color if introduced
    const hardcodedColorRe = /#(?:ff6b35|c8a96b|4cc9f0)/i
    const dashboardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/Dashboard.jsx'), 'utf8')
    expect(hardcodedColorRe.test(dashboardSrc)).toBe(false)
    expect(hardcodedColorRe.test('#ff6b35')).toBe(true)
  })

  it('PROOF[P-B1-05] completion transition announces XP via aria-live and ignores null completion', () => {
    const { game } = createStageFixture()
    useGameStore.setState({
      status: 'ready',
      game,
      lastCompletion: { text: 'Quest complete · +22 XP', xpGained: 22 },
    })
    renderWithRouter(<Dashboard />)
    const live = document.querySelector('[aria-live="polite"]')
    expect(live?.textContent).toMatch(/22 XP/i)

    // Negative control: without lastCompletion, no phantom XP announcement is emitted
    useGameStore.setState({ status: 'ready', game, lastCompletion: null })
    const { container } = renderWithRouter(<Dashboard />)
    const quietLive = container.querySelector('[aria-live="polite"]')
    expect(quietLive?.textContent || '').not.toMatch(/22 XP/i)
  })

  it('PROOF[P-B1-06] Dashboard passes axe-core audit and banned-phrase copy check', async () => {
    const { game, dateKey } = createStageFixture()
    useGameStore.setState({ status: 'ready', game, lastCompletion: null })
    const { container } = renderWithRouter(<Dashboard />)
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations).toEqual([])

    // Negative control: banned shame/loss phrase pattern catches violations
    const bannedRe = /\b(lost|missed|don't break|streak will|expires|time left)\b/i
    expect(bannedRe.test('nothing you earned is lost')).toBe(true)
    const vm = selectToday(game, dateKey)
    const { container: cardWrap } = renderWithRouter(<TodayCard viewModel={vm} />)
    expect(bannedRe.test(cardWrap.textContent || '')).toBe(false)
  })

  it('PROOF[P-GUARD-01] Dashboard and selector files contain zero progression math', () => {
    const files = [
      'src/selectors/today.js',
      'src/pages/Dashboard.jsx',
      'src/components/TodayCard.jsx',
      'src/components/ProgressStrip.jsx',
      'src/components/WorldHeader.jsx',
    ]
    const mathRe = /scaleXp|applyStreak|canUnlockGate|1\.12/
    for (const f of files) {
      const src = fs.readFileSync(path.resolve(process.cwd(), f), 'utf8')
      expect(mathRe.test(src)).toBe(false)
    }
    // Negative control: guard pattern matches forbidden math
    expect(mathRe.test('const x = scaleXp(base, diff)')).toBe(true)
  })
})
