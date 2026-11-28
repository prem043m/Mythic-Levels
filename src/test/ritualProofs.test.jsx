import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import Ritual from '@/pages/Ritual'
import RubricLive from '@/components/RubricLive'
import { useGameStore } from '@/store/useGameStore'
import { getGateById } from '@/data/catalog'
import { applyRitualAction, ritualSpec } from '@/services/progression/ritual'
import { createStageFixture } from '@/test/todayFixtures'

function makeRitualGame({ elapsedMinutes = 1, interruptions = [] } = {}) {
  const { game } = createStageFixture()
  const gate = getGateById('beast-01')
  const days = {}
  for (const d of gate.days) {
    days[d.day] = {
      completedAt: '2026-11-24T10:00:00.000Z',
      reflection: 'During study I put my phone away and focused for twenty minutes.',
    }
  }
  const now = Date.now()
  const start = now - elapsedMinutes * 60000
  game.progress.gates['beast-01'] = {
    unlocked: true,
    days,
    ritual: {
      attempts: [
        {
          id: 'ritual-test-1',
          status: 'active',
          task: 'Read chapter 3',
          intention: 'Finish without checking phone',
          segments: [{ start, end: null }],
          interruptions: [...interruptions],
          createdAt: new Date(start).toISOString(),
        },
      ],
    },
  }
  return { game, gate }
}

function renderRitual(game) {
  useGameStore.setState({ status: 'ready', game })
  return render(
    <MemoryRouter initialEntries={['/ritual/beast-01']}>
      <Routes>
        <Route path="/ritual/:gateId" element={<Ritual />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('WP2 Ritual page fixes & proofs', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('PROOF[P-B6-01] distraction box provides Add button, Enter hint, and separate Pause', () => {
    const { game } = makeRitualGame()
    renderRitual(game)

    const addBtn = screen.getByRole('button', { name: 'Add' })
    const pauseBtn = screen.getByRole('button', { name: 'Pause' })
    const input = screen.getByPlaceholderText('What pulled you away?')

    // Negative control: empty input keeps Add disabled
    expect(addBtn).toBeDisabled()
    expect(pauseBtn).toBeEnabled()
    expect(screen.getByText(/Press Enter or click Add/i)).toBeInTheDocument()

    // Positive: typing enables Add, submitting logs interruption while staying active
    fireEvent.change(input, { target: { value: 'Phone buzzed on desk' } })
    expect(addBtn).toBeEnabled()
    fireEvent.click(addBtn)
    expect(screen.getByText(/1 interruption\(s\) recorded\./i)).toBeInTheDocument()
    expect(screen.getByText('You are in the sitting.')).toBeInTheDocument()
  })

  it('PROOF[P-B6-02] Nothing pulled me away and distraction logging are mutually exclusive in UI', () => {
    const { game } = makeRitualGame()
    renderRitual(game)

    const checkbox = screen.getByRole('checkbox', { name: /Nothing pulled me away/i })
    const input = screen.getByPlaceholderText('What pulled you away?')

    // Positive: checking "Nothing pulled me away" disables the distraction input
    fireEvent.click(checkbox)
    expect(checkbox).toBeChecked()
    expect(input).toBeDisabled()

    // Negative control: when an interruption exists, checkbox is unchecked and disabled with explanation
    const { game: gameWithInt } = makeRitualGame({
      interruptions: [{ at: Date.now() - 1000, note: 'Notification' }],
    })
    act(() => {
      useGameStore.setState({ status: 'ready', game: gameWithInt })
    })
    expect(checkbox).not.toBeChecked()
    expect(checkbox).toBeDisabled()
    expect(screen.getByText(/Disabled because you logged a distraction above\./i)).toBeInTheDocument()
  })

  it('PROOF[P-B6-03] Complete the ritual is disabled below engine minMinutes and enabled at minimum', () => {
    const { game: shortGame, gate } = makeRitualGame({ elapsedMinutes: 1 })
    const spec = ritualSpec(gate)
    renderRitual(shortGame)

    // Negative control: at 1 min (< spec.minMinutes), Complete button is disabled and engine rejects finish
    const completeBtn = screen.getByRole('button', { name: 'Complete the ritual' })
    expect(completeBtn).toBeDisabled()
    expect(screen.getByText(new RegExp(`of the ${spec.minMinutes} active minutes`, 'i'))).toBeInTheDocument()

    const cloned = structuredClone(shortGame.progress.gates['beast-01'])
    const engineReject = applyRitualAction(cloned, gate, 'finish', {
      outcome: 'yes',
      noInterruptions: true,
      selfRating: 4,
      reflection: 'During study today I noticed my phone buzzed and I put it in another room so I finished.',
    })
    expect(engineReject.ok).toBe(false)
    expect(engineReject.error).toBe('too-short')

    // Positive: at >= spec.minMinutes, Complete button is enabled
    const { game: fullGame } = makeRitualGame({ elapsedMinutes: spec.minMinutes })
    renderRitual(fullGame)
    const buttons = screen.getAllByRole('button', { name: 'Complete the ritual' })
    expect(buttons[buttons.length - 1]).toBeEnabled()
  })

  it('PROOF[P-B6-04] compact sticky timer stays visible alongside Closing section', () => {
    const { game } = makeRitualGame({ elapsedMinutes: 5 })
    const { unmount } = renderRitual(game)

    const compactTimer = screen.getByLabelText('Compact ritual timer')
    expect(compactTimer).toBeInTheDocument()
    expect(compactTimer.className).toContain('sticky')
    expect(compactTimer.textContent).toMatch(/5 of \d+ min minimum/i)
    unmount()

    // Negative control: when no attempt is active (preparation phase), compact timer is not shown
    const { game: prepGame } = makeRitualGame()
    prepGame.progress.gates['beast-01'].ritual = { attempts: [] }
    renderRitual(prepGame)
    expect(screen.queryByLabelText('Compact ritual timer')).not.toBeInTheDocument()
  })

  it('PROOF[P-B6-05] rating and outcome pills expose selection semantics and 44px targets', () => {
    const { game } = makeRitualGame({ elapsedMinutes: 5 })
    renderRitual(game)

    // Negative control: rating pills start unselected (aria-pressed="false")
    const pill3 = screen.getByRole('button', { name: '3' })
    expect(pill3).toHaveAttribute('aria-pressed', 'false')
    expect(pill3.className).toContain('min-h-[44px]')

    // Positive: clicking pill updates aria-pressed="true"; outcome radio updates checked state
    fireEvent.click(pill3)
    expect(pill3).toHaveAttribute('aria-pressed', 'true')

    const yesRadio = screen.getByRole('radio', { name: 'Yes' })
    expect(yesRadio).not.toBeChecked()
    fireEvent.click(yesRadio)
    expect(yesRadio).toBeChecked()
  })

  it('PROOF[P-B6-06] RubricLive helper text describes keyword and structure cues without implying semantic understanding', () => {
    const gate = getGateById('beast-01')
    render(<RubricLive text="" gate={gate} phase="ritual" others={[]} />)

    expect(screen.getByText(/Acceptance checks for Gate keywords and at least 2 of the stage’s key structure cues/i)).toBeInTheDocument()
    expect(screen.getByText(/not whether your account is true or its deeper meaning/i)).toBeInTheDocument()
    // Negative control: empty input does not render acceptance/rejection status or checklist
    expect(screen.queryByRole('list', { name: 'Reflection checklist' })).not.toBeInTheDocument()
  })

  it('PROOF[P-B6-07] reflection field displays live character and word counter', () => {
    const { game } = makeRitualGame({ elapsedMinutes: 5 })
    renderRitual(game)

    // Negative control: empty reflection starts at 0 characters · 0 words
    expect(screen.getByText(/0 characters · 0 words/i)).toBeInTheDocument()

    // Positive: typing updates live character and word counts
    const textarea = screen.getByRole('textbox', { name: /Reflection/i })
    fireEvent.change(textarea, { target: { value: 'I stayed focused today.' } })
    expect(screen.getByText(/23 characters · 4 words/i)).toBeInTheDocument()
  })
})
