export const COMMITMENT_STATES = Object.freeze([
  'proposed',
  'active',
  'extended',
  'completed',
  'abandoned',
  'recovery',
])

export const COMMITMENT_EVENTS = Object.freeze([
  'ACCEPT',
  'EXTEND',
  'COMPLETE',
  'ABANDON',
  'START_RECOVERY',
])

export const COMMITMENT_TRANSITIONS = Object.freeze({
  proposed: {
    ACCEPT: 'active',
  },
  active: {
    EXTEND: 'extended',
    COMPLETE: 'completed',
    ABANDON: 'abandoned',
  },
  extended: {
    COMPLETE: 'completed',
    ABANDON: 'abandoned',
  },
  completed: {},
  abandoned: {
    START_RECOVERY: 'recovery',
  },
  recovery: {
    ACCEPT: 'active',
  },
})

export function transitionCommitment(currentState, event) {
  if (!COMMITMENT_STATES.includes(currentState)) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  const next = COMMITMENT_TRANSITIONS[currentState]?.[event]
  if (!next) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  return { ok: true, state: next }
}
