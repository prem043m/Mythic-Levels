import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import AdvisoryFeedback from '@/components/AdvisoryFeedback'
import { EXCEPTION_CODES } from '@/proof/exceptions'
import { SEMANTIC_STATUS_COPY } from '@/services/evaluation/advisory'

const SECTION_5_CODES = [
  EXCEPTION_CODES.SEMANTIC_CONSENT_OFF,
  EXCEPTION_CODES.SEMANTIC_NOT_CONFIGURED,
  EXCEPTION_CODES.SEMANTIC_SESSION_EXPIRED,
  EXCEPTION_CODES.SEMANTIC_RATE_LIMITED,
  EXCEPTION_CODES.SEMANTIC_TIMEOUT,
  EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR,
  EXCEPTION_CODES.SEMANTIC_MALFORMED,
]

describe('WP-API3 Section 5 Semantic Status Proofs', () => {
  it('PROOF[P-API-05] every Section 5 semantic code renders its authored copy and next action', () => {
    for (const code of SECTION_5_CODES) {
      const meta = SEMANTIC_STATUS_COPY[code]
      expect(meta).toBeTruthy()
      const { unmount } = render(
        <MemoryRouter>
          <AdvisoryFeedback state={{ status: 'error', code }} onRetry={() => {}} />
        </MemoryRouter>
      )
      expect(screen.getByText(meta.message, { exact: false })).toBeInTheDocument()
      expect(screen.getByText(`(${code})`)).toBeInTheDocument()
      if (meta.actionLabel) {
        expect(screen.getByText(meta.actionLabel)).toBeInTheDocument()
      }
      unmount()
    }

    // Negative control: unknown/fallback code renders generic safe notice without crashing
    render(
      <MemoryRouter>
        <AdvisoryFeedback state={{ status: 'error', code: EXCEPTION_CODES.UNKNOWN }} />
      </MemoryRouter>
    )
    expect(screen.getByText(/Scored without the semantic check\./i)).toBeInTheDocument()
  })
})
