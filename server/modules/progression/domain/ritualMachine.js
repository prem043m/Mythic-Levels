export const RITUAL_STATES = Object.freeze([
  'sitting',
  'minimum-reached',
  'completed',
])

export const RITUAL_EVENTS = Object.freeze([
  'REACH_MINIMUM',
  'COMPLETE',
])

export const RITUAL_TRANSITIONS = Object.freeze({
  sitting: {
    REACH_MINIMUM: 'minimum-reached',
  },
  'minimum-reached': {
    COMPLETE: 'completed',
  },
  completed: {},
})

export function transitionRitual(currentState, event) {
  if (!RITUAL_STATES.includes(currentState)) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  const next = RITUAL_TRANSITIONS[currentState]?.[event]
  if (!next) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  return { ok: true, state: next }
}
