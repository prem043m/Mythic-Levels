import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import RewardBreakdown from '@/components/RewardBreakdown'
import Gate from '@/pages/Gate'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'
import { api } from '@/services/api/client'

describe('RewardBreakdown component & Gate integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    useGameStore.setState({
      game: createInitialState({ name: 'Seeker' }),
      serverProgression: true,
      lastResult: null,
    })
  })

  it('renders tier badge, 4 rubric bars, XP/attribute/resource deltas, and feedback', () => {
    render(
      <RewardBreakdown
        checkedBy="semantic"
        rubric={{
          verdict: 'accepted',
          tier: 'gold',
          multiplier: 1.35,
          overallScore: 86,
          dimensions: { specificity: 88, alignment: 85, honesty: 84, depth: 87 },
          feedback: {
            summary: 'Strong, specific reflection with clear behavioral insight.',
            strengths: ['Grounded in a concrete situation and action.'],
            missing: [],
          },
          rewards: {
            xp: 27,
            attributes: { awareness: 2, focus: 1 },
            resources: { ap: 5, dp: 3, cp: 0, mp: 0, sp: 0, kp: 0 },
          },
        }}
      />,
    )

    expect(screen.getByText('GOLD')).toBeInTheDocument()
    expect(screen.getByText(/Score 86\/100 → GOLD \(1\.35×\) · Base 20 XP × 1\.35 = \+27 XP/)).toBeInTheDocument()
    expect(screen.getByText('Specificity 30%')).toBeInTheDocument()
    expect(screen.getByText('Alignment 25%')).toBeInTheDocument()
    expect(screen.getByText('Honesty 20%')).toBeInTheDocument()
    expect(screen.getByText('Depth 25%')).toBeInTheDocument()
    expect(screen.getByText('+27 XP')).toBeInTheDocument()
    expect(screen.getByText('+2 Awareness')).toBeInTheDocument()
    expect(screen.getByText('+5 AP')).toBeInTheDocument()
    expect(screen.getByText(/Strong, specific reflection/i)).toBeInTheDocument()
  })

  it('renders REVISE breakdown with 0 XP and missing items in Gate.jsx on needs-revision', async () => {
    vi.spyOn(api, 'submitStageSubmission').mockResolvedValueOnce({
      ok: false,
      error: 'needs-revision',
      decision: 'NEEDS_REVISION',
      checkedBy: 'keywords',
      semanticStatus: 'SEMANTIC_OFF',
      rewards: { xp: 0, cp: 0, ap: 0 },
      rubric: {
        verdict: 'revise',
        tier: 'none',
        multiplier: 0,
        overallScore: 22,
        dimensions: { specificity: 18, alignment: 22, honesty: 30, depth: 15 },
        feedback: {
          summary: 'Too brief to evaluate.',
          strengths: [],
          missing: ['Name the exact time, place, or trigger you encountered.'],
        },
        rewards: { xp: 0, attributes: {}, resources: { cp: 0, ap: 0, mp: 0, sp: 0, dp: 0, kp: 0 } },
      },
    })

    render(
      <MemoryRouter initialEntries={['/gate/beast-01']}>
        <Routes>
          <Route path="/gate/:gateId" element={<Gate />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getAllByRole('button', { name: /Begin/i })[0])
    const tbs = screen.getAllByRole('textbox')
    fireEvent.change(tbs[0], { target: { value: 'short' } })
    fireEvent.click(screen.getAllByRole('button', { name: /check and seal this stage/i })[0])

    await waitFor(() => {
      expect(screen.getByText('REVISE')).toBeInTheDocument()
    })
    expect(screen.getByText(/Score 22\/100 → REVISE \(0×\) · Below 45 threshold/)).toBeInTheDocument()
    expect(screen.getByText('0 XP')).toBeInTheDocument()
    expect(screen.getByText(/Name the exact time, place, or trigger/i)).toBeInTheDocument()
  })

  it('generates a new attemptKey when editing and resubmitting after needs-revision', async () => {
    const submitSpy = vi.spyOn(api, 'submitStageSubmission')
      .mockResolvedValueOnce({
        ok: false,
        error: 'needs-revision',
        decision: 'NEEDS_REVISION',
        checkedBy: 'keywords',
        semanticStatus: 'SEMANTIC_OFF',
        rewards: { xp: 0, cp: 0, ap: 0 },
        rubric: {
          verdict: 'revise',
          tier: 'none',
          multiplier: 0,
          overallScore: 22,
          dimensions: { specificity: 18, alignment: 22, honesty: 30, depth: 15 },
          feedback: { summary: 'Too brief.', strengths: [], missing: ['Add detail.'] },
          rewards: { xp: 0, attributes: {}, resources: { cp: 0, ap: 0, mp: 0, sp: 0, dp: 0, kp: 0 } },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        decision: 'ACCEPTED',
        level: { level: 1, intoLevel: 27, toNext: 73 },
        checkedBy: 'semantic',
        semanticStatus: 'SEMANTIC_SCORED',
        rewards: { xp: 27, cp: 2, ap: 5 },
        rubric: {
          verdict: 'accepted',
          tier: 'gold',
          multiplier: 1.35,
          overallScore: 86,
          dimensions: { specificity: 88, alignment: 85, honesty: 84, depth: 87 },
          feedback: { summary: 'Strong reflection.', strengths: ['Concrete detail.'], missing: [] },
          rewards: { xp: 27, attributes: { awareness: 2 }, resources: { cp: 2, ap: 5, mp: 0, sp: 0, dp: 0, kp: 0 } },
        },
      })

    render(
      <MemoryRouter initialEntries={['/gate/beast-01']}>
        <Routes>
          <Route path="/gate/:gateId" element={<Gate />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getAllByRole('button', { name: /Begin/i })[0])
    const tbs = screen.getAllByRole('textbox')
    fireEvent.change(tbs[0], { target: { value: 'short' } })
    fireEvent.click(screen.getAllByRole('button', { name: /check and seal this stage/i })[0])

    await waitFor(() => {
      expect(screen.getByText('REVISE')).toBeInTheDocument()
    })
    const firstKey = submitSpy.mock.calls[0][1]

    fireEvent.change(tbs[0], { target: { value: 'At my desk at 8am, I placed my phone in another room and noticed the urge to switch tabs.' } })
    fireEvent.click(screen.getAllByRole('button', { name: /check and seal this stage/i })[0])

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(2)
    })
    const secondKey = submitSpy.mock.calls[1][1]
    expect(secondKey).toBeTruthy()
    expect(secondKey).not.toBe(firstKey)
  })

  it('renders Gate with a realistic accepted lastResult (including nested attributes & resources) without crashing', () => {
    useGameStore.setState({
      lastResult: {
        ok: true,
        gateId: 'beast-01',
        questId: 'beast-01-day-1',
        checkedBy: 'semantic',
        semanticStatus: 'SEMANTIC_SCORED',
        level: { level: 4, intoLevel: 69, toNext: 212 },
        mastery: 0.14,
        achievements: [],
        titles: [],
        rewards: {
          xp: 45,
          cp: 2,
          ap: 5,
          attributes: { awareness: 10, wisdom: 2 },
          resources: { cp: 2, ap: 5, mp: 0, sp: 0, dp: 0, kp: 0 },
        },
        rubric: {
          verdict: 'accepted',
          tier: 'gold',
          multiplier: 1.35,
          overallScore: 86,
          dimensions: { specificity: 88, alignment: 85, honesty: 84, depth: 87 },
          feedback: {
            summary: 'Strong, specific reflection.',
            strengths: ['Grounded in a concrete situation.'],
            missing: [],
          },
          rewards: {
            xp: 45,
            attributes: { awareness: 10, wisdom: 2 },
            resources: { cp: 2, ap: 5, mp: 0, sp: 0, dp: 0, kp: 0 },
          },
        },
      },
    })

    render(
      <MemoryRouter initialEntries={['/gate/beast-01']}>
        <Routes>
          <Route path="/gate/:gateId" element={<Gate />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('GOLD')).toBeInTheDocument()
    expect(screen.getByText(/Gate mastery 14%/i)).toBeInTheDocument()
    expect(screen.getAllByText('+45 XP').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('+10 Awareness')).toBeInTheDocument()
    expect(screen.getByText('+2 Wisdom')).toBeInTheDocument()
    expect(screen.getByText(/Strong, specific reflection\./i)).toBeInTheDocument()
  })

  it('shows persisted semantic tier badge and evaluation breakdown on completed stage rows after reload', () => {
    const state = createInitialState({ name: 'Seeker' })
    state.progress.gates['beast-01'].days[1] = {
      completedAt: '2026-12-26T10:00:00.000Z',
      completedDate: '2026-12-26',
      reflection: 'Concrete reflection on stage 1.',
      semanticEvaluation: {
        tier: 'mythic',
        overallScore: 94,
        checkedBy: 'semantic',
        rubric: {
          verdict: 'accepted',
          tier: 'mythic',
          multiplier: 1.6,
          overallScore: 94,
          dimensions: { specificity: 94, alignment: 95, honesty: 92, depth: 95 },
          feedback: {
            summary: 'Exceptional clarity, candor, and insight into your practice.',
            strengths: ['Grounded in a concrete situation and action.'],
            missing: [],
          },
          rewards: { xp: 32, attributes: { awareness: 2 }, resources: { cp: 2, ap: 6 } },
        },
      },
    }
    useGameStore.setState({ game: state, lastResult: null })

    render(
      <MemoryRouter initialEntries={['/gate/beast-01']}>
        <Routes>
          <Route path="/gate/:gateId" element={<Gate />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText(/MYTHIC · 94\/100 · Semantic review/i)).toBeInTheDocument()
    expect(screen.getByText(/View evaluation · Improve this reflection/i)).toBeInTheDocument()
    expect(screen.getByText(/Exceptional clarity, candor, and insight/i)).toBeInTheDocument()
  })
})
