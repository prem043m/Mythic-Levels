import { selectToday } from '@/selectors/today'
import { EXCEPTION_CODES } from '@/proof/exceptions'
import { PROOF_REGISTRY_DATA } from '@/proof/registryData'

const RUNTIME_CHECKS = {
  'P-B1-01': () => {
    const loading = selectToday({ status: 'loading' }, '2026-11-25')
    const err = selectToday({ status: 'error', loadError: 'read-failed' }, '2026-11-25')
    if (loading.state !== 'loading' || err.state !== 'error') {
      return { ok: false, code: EXCEPTION_CODES.UNKNOWN, reason: 'SELECTOR_STATE_MISMATCH' }
    }
    return { ok: true }
  },
  'P-B1-04': () => {
    if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
      return { ok: true }
    }
    const styles = getComputedStyle(document.documentElement)
    const tokens = ['--color-ember', '--color-ancient', '--color-cosmic']
    const missing = tokens.filter((t) => !styles.getPropertyValue(t).trim())
    if (missing.length && typeof window !== 'undefined' && document.styleSheets?.length > 0) {
      return { ok: false, code: EXCEPTION_CODES.ATMOSPHERE_TOKEN_MISSING, reason: 'TOKEN_MISSING' }
    }
    return { ok: true }
  },
  'P-PRF-01': () => {
    if (Object.keys(EXCEPTION_CODES).length < 8) {
      return { ok: false, code: EXCEPTION_CODES.UNKNOWN, reason: 'ENUM_INCOMPLETE' }
    }
    return { ok: true }
  },
}

/**
 * Registry of features and fixes with machine-checkable proof mappings.
 * Status: 'active' | 'blocked' | 'manual'
 */
export const PROOF_REGISTRY = Object.freeze(
  PROOF_REGISTRY_DATA.map((entry) => ({
    ...entry,
    ...(RUNTIME_CHECKS[entry.id] ? { runtimeCheck: RUNTIME_CHECKS[entry.id] } : {}),
  }))
)

export function getRegistryEntry(id) {
  return PROOF_REGISTRY.find((entry) => entry.id === id) || null
}
