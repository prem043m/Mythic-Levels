import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  EXCEPTION_CODES,
  reportException,
  getExceptions,
  clearExceptions,
  MAX_EXCEPTIONS,
} from '@/proof/exceptions'
import { PROOF_REGISTRY } from '@/proof/registry'
import Diagnostics from '@/pages/Diagnostics'
import ExceptionNotice from '@/components/ExceptionNotice'

describe('Feature Proof system (WP0)', () => {
  beforeEach(() => {
    clearExceptions()
  })

  it('PROOF[P-PRF-01] exception reporter accepts structured detail and rejects free text', () => {
    // Positive: structured enum, number, boolean
    const entry = reportException({
      feature: 'P-PRF-01',
      code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE,
      severity: 'warn',
      detail: { status: 503, fallback: true, reason: 'TIMEOUT' },
    })
    expect(entry.code).toBe('SEMANTIC_UNAVAILABLE')
    expect(entry.detail).toEqual({ status: 503, fallback: true, reason: 'TIMEOUT' })
    expect(getExceptions()).toHaveLength(1)

    // Negative control: free text / player text / unknown code must be rejected
    expect(() =>
      reportException({
        feature: 'P-PRF-01',
        code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE,
        detail: { reflection: 'I felt distracted during my study session today' },
      })
    ).toThrow(TypeError)

    expect(() =>
      reportException({
        feature: 'P-PRF-01',
        code: 'NOT_A_REAL_CODE',
      })
    ).toThrow(TypeError)

    // Ring buffer caps at MAX_EXCEPTIONS
    for (let i = 0; i < MAX_EXCEPTIONS + 10; i++) {
      reportException({ feature: 'P-PRF-01', code: EXCEPTION_CODES.UNKNOWN, detail: { index: i } })
    }
    expect(getExceptions()).toHaveLength(MAX_EXCEPTIONS)
  })

  it('PROOF[P-PRF-01] proof runner returns non-zero when an active proof fails', () => {
    const tmpTest = path.resolve(process.cwd(), `src/test/.tmp-proof-fail-${process.pid}.test.js`)
    const tmpReport = path.join(os.tmpdir(), `mythic-proof-report-${process.pid}-${Date.now()}.md`)
    fs.writeFileSync(
      tmpTest,
      `import { it, expect } from 'vitest'\nit('PROOF[P-PRF-01] synthetic failing control', () => { expect(1).toBe(2) })\n`,
      'utf8'
    )
    try {
      const res = spawnSync(
        process.execPath,
        ['scripts/proof.mjs', '--skip-server', '--vitest-file', tmpTest, '--report', tmpReport],
        { cwd: process.cwd(), encoding: 'utf8' }
      )
      // Negative control: failing proof must exit non-zero and emit EXCEPTION block
      expect(res.status).not.toBe(0)
      expect(res.stdout).toContain('FAIL')
      expect(res.stdout).toContain('EXCEPTION: P-PRF-01')
    } finally {
      if (fs.existsSync(tmpTest)) fs.unlinkSync(tmpTest)
      if (fs.existsSync(tmpReport)) fs.unlinkSync(tmpReport)
    }
  }, 60000)

  it('PROOF[P-PRF-01] diagnostics page renders registered features and runtime exceptions, and ExceptionNotice shows code', () => {
    // Positive clean state
    const { unmount } = render(
      <MemoryRouter>
        <Diagnostics />
      </MemoryRouter>
    )
    expect(screen.getByRole('heading', { name: 'Diagnostics' })).toBeInTheDocument()
    for (const entry of PROOF_REGISTRY) {
      expect(screen.getByText(entry.id)).toBeInTheDocument()
    }
    unmount()

    // Negative control: reporting an exception surfaces EXCEPTION badge + code in Diagnostics and ExceptionNotice
    reportException({
      feature: 'P-B1-01',
      code: EXCEPTION_CODES.STORAGE_UNAVAILABLE,
      severity: 'error',
    })
    render(
      <MemoryRouter>
        <Diagnostics />
        <ExceptionNotice code={EXCEPTION_CODES.SEMANTIC_UNAVAILABLE} message="Scored without the semantic check." />
      </MemoryRouter>
    )
    expect(screen.getAllByText('EXCEPTION').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('STORAGE_UNAVAILABLE').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/Scored without the semantic check\./)).toBeInTheDocument()
    expect(screen.getByText(/\(SEMANTIC_UNAVAILABLE\)/)).toBeInTheDocument()
  }, 15000)
})
