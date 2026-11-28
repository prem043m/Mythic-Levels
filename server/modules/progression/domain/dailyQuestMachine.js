export const DAILY_QUEST_STATES = Object.freeze([
  'suggested',
  'active',
  'completed',
  'lapsed',
  're-entry',
])

export const DAILY_QUEST_EVENTS = Object.freeze([
  'ACCEPT',
  'COMPLETE',
  'LAPSE',
  'RESTART',
])

export const DAILY_QUEST_TRANSITIONS = Object.freeze({
  suggested: {
    ACCEPT: 'active',
    LAPSE: 'lapsed',
  },
  active: {
    COMPLETE: 'completed',
    LAPSE: 'lapsed',
  },
  completed: {},
  lapsed: {
    RESTART: 're-entry',
  },
  're-entry': {
    ACCEPT: 'active',
  },
})

export function transitionDailyQuest(currentState, event) {
  if (!DAILY_QUEST_STATES.includes(currentState)) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  const next = DAILY_QUEST_TRANSITIONS[currentState]?.[event]
  if (!next) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  return { ok: true, state: next }
}
