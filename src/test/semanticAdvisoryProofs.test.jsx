import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import fs from 'node:fs'
import path from 'node:path'
import Gate from '@/pages/Gate'
import Settings from '@/pages/Settings'
import AdvisoryFeedback from '@/components/AdvisoryFeedback'
import { useGameStore } from '@/store/useGameStore'
import { applySettings } from '@/services/settings/settings'
import { requestSemanticAdvisory } from '@/services/evaluation/advisory'
import { clearExceptions, getExceptions } from '@/proof/exceptions'
import { createStageFixture } from '@/test/todayFixtures'

function listClientFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'test') continue
      out.push(...listClientFiles(full))
    } else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

const VALID_SUBMISSION = {
  situation: 'During morning study I noticed my phone on the desk.',
  reflection: 'Today I put my phone in another room and read for twenty minutes because notifications were distracting me. Next time I will keep it out of reach.',
}

describe('WP3 Semantic Advisory Proofs (B7)', () => {
  beforeEach(() => {
    clearExceptions()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('PROOF[P-B7-01] Gemini key and SDK never appear in client source or VITE_ variables', () => {
    const srcFiles = listClientFiles(path.resolve(process.cwd(), 'src'))
    const secretRe = /GEMINI_API_KEY|VITE_GEMINI|@google\/genai/
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8')
      expect(secretRe.test(content)).toBe(false)
    }
    // Negative control: pattern catches leaked env var or SDK import
    expect(secretRe.test('const k = import.meta.env.VITE_GEMINI_KEY')).toBe(true)
    expect(secretRe.test("import { GoogleGenAI } from '@google/genai'")).toBe(true)
  })

  it('PROOF[P-B7-02] advisory setting defaults OFF and triggers zero network calls when off', async () => {
    const { game } = createStageFixture()
    expect(Boolean(game.settings.semanticAdvisory)).toBe(false)

    // Settings renders toggle unchecked by default with owner-review disclosure
    useGameStore.setState({ status: 'ready', game })
    const { unmount } = render(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('tab', { name: 'Account & Sync' }))
    const toggle = await screen.findByRole('checkbox', { name: /AI-assisted feedback on Gate reflections/i })
    expect(toggle).not.toBeChecked()
    expect(screen.getByText(/For owner review:/i)).toBeInTheDocument()
    unmount()

    // Negative/positive control: with setting OFF, submitting a stage makes zero fetch calls
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    useGameStore.setState({ status: 'ready', game })
    render(
      <MemoryRouter initialEntries={['/gate/beast-01']}>
        <Routes>
          <Route path="/gate/:gateId" element={<Gate />} />
        </Routes>
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: /Begin ·/i }))
    const boxes = screen.getAllByRole('textbox')
    fireEvent.change(boxes[0], { target: { value: VALID_SUBMISSION.situation } })
    fireEvent.change(boxes[boxes.length - 1], { target: { value: VALID_SUBMISSION.reflection } })
    fireEvent.click(screen.getByRole('button', { name: /I did it — check and seal this stage/i }))
    expect(fetchSpy).not.toHaveBeenCalled()
  }, 15000)

  it('PROOF[P-B7-03] semantic failure or malformed response records exception and renders visible notice', async () => {
    const badFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'provider-unavailable' }),
    })
    const res = await requestSemanticAdvisory({
      gateId: 'beast-01',
      stageId: 'beast-01-day-1',
      fields: VALID_SUBMISSION,
      fetchImpl: badFetch,
    })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('SEMANTIC_NOT_CONFIGURED')
    expect(getExceptions().at(-1)?.code).toBe('SEMANTIC_NOT_CONFIGURED')

    render(
      <MemoryRouter>
        <AdvisoryFeedback state={{ status: 'error', code: res.code }} />
      </MemoryRouter>
    )
    expect(screen.getByText(/isn't set up on this server/i)).toBeInTheDocument()
    expect(screen.getByText(/\(SEMANTIC_NOT_CONFIGURED\)/)).toBeInTheDocument()

    // Negative control: malformed JSON payload triggers SEMANTIC_MALFORMED
    const malformedFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ rawText: 'unvalidated' }),
    })
    const malformedRes = await requestSemanticAdvisory({
      gateId: 'beast-01',
      stageId: 'beast-01-day-1',
      fields: VALID_SUBMISSION,
      fetchImpl: malformedFetch,
    })
    expect(malformedRes.ok).toBe(false)
    expect(malformedRes.code).toBe('SEMANTIC_MALFORMED')
  })

  it('PROOF[P-B7-04] stage evaluation and rewards are identical with and without semantic advisory', async () => {
    const { game: gOff } = createStageFixture()
    const gOn = applySettings(structuredClone(gOff), { semanticAdvisory: true })

    useGameStore.setState({ status: 'ready', game: gOff })
    const resOff = useGameStore.getState().complete('beast-01', 'beast-01-day-1', { submission: VALID_SUBMISSION }, 10)
    const xpOff = useGameStore.getState().game.player.xp

    useGameStore.setState({ status: 'ready', game: gOn })
    const resOn = useGameStore.getState().complete('beast-01', 'beast-01-day-1', { submission: VALID_SUBMISSION }, 10)
    const xpOn = useGameStore.getState().game.player.xp

    expect(resOff.ok).toBe(true)
    expect(resOn.ok).toBe(true)
    expect(xpOn).toBe(xpOff)
    expect(resOn.evaluation.qualityScore).toBe(resOff.evaluation.qualityScore)

    // Negative control: changing difficulty setting DOES change XP, proving equality above is real
    const gAustere = applySettings(structuredClone(gOff), { difficulty: 'austere' })
    useGameStore.setState({ status: 'ready', game: gAustere })
    useGameStore.getState().complete('beast-01', 'beast-01-day-1', { submission: VALID_SUBMISSION }, 10)
    expect(useGameStore.getState().game.player.xp).not.toBe(xpOff)
  })

  it('PROOF[P-B7-05] advisory path never logs or persists player reflection text', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const secretMarker = 'UNIQUE_SYNTHETIC_REFLECTION_MARKER_9472'
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        advisory: true,
        progressionModified: false,
        onTopic: true,
        statusCode: 'ACTION_COMPLETED',
        strongCodes: ['HAS_ACTION_EVIDENCE'],
        addCodes: [],
      }),
    })

    const okRes = await requestSemanticAdvisory({
      gateId: 'beast-01',
      stageId: 'beast-01-day-1',
      fields: { reflection: `Today I practiced with ${secretMarker}.` },
      fetchImpl: fetchMock,
    })
    expect(okRes.ok).toBe(true)

    // Negative control: also test failure path does not leak reflection text into exceptions or sessionStorage
    const failFetch = vi.fn().mockRejectedValue(new Error('network'))
    await requestSemanticAdvisory({
      gateId: 'beast-01',
      stageId: 'beast-01-day-1',
      fields: { reflection: `Today I practiced with ${secretMarker}.` },
      fetchImpl: failFetch,
    })

    const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errSpy.mock.calls].flat().join(' ')
    expect(allLogs).not.toContain(secretMarker)
    expect(JSON.stringify(getExceptions())).not.toContain(secretMarker)
    expect(window.sessionStorage.getItem('mythic_proof_exceptions_v1') || '').not.toContain(secretMarker)
  })
})
