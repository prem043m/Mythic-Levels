export const COACH_HISTORY_KEY = 'mythic-levels:coach-history'
const MAX_COACH_ENTRIES = 50

export function loadCoachHistory(accountKey = 'guest') {
  try {
    const raw = window.localStorage.getItem(COACH_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return []
    if (parsed.accountKey && parsed.accountKey !== accountKey) return []
    if (!Array.isArray(parsed.entries)) return []
    return parsed.entries
      .filter((item) => item && typeof item.question === 'string' && typeof item.answer === 'string')
      .slice(0, MAX_COACH_ENTRIES)
  } catch {
    return []
  }
}

export function saveCoachHistory(accountKey = 'guest', entries = []) {
  try {
    const trimmed = Array.isArray(entries) ? entries.slice(0, MAX_COACH_ENTRIES) : []
    window.localStorage.setItem(
      COACH_HISTORY_KEY,
      JSON.stringify({ accountKey, entries: trimmed }),
    )
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCoachHistory() {
  try {
    window.localStorage.removeItem(COACH_HISTORY_KEY)
  } catch {
    // Ignore storage errors
  }
}
