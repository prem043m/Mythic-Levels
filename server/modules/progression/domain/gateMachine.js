export const GATE_STATES = Object.freeze([
  'locked',
  'available',
  'in-progress',
  'mastery-pending',
  'complete',
])

export const GATE_EVENTS = Object.freeze([
  'UNLOCK',
  'START',
  'COMPLETE_STAGES',
  'PASS_MASTERY',
])

export const GATE_TRANSITIONS = Object.freeze({
  locked: {
    UNLOCK: 'available',
  },
  available: {
    START: 'in-progress',
  },
  'in-progress': {
    COMPLETE_STAGES: 'mastery-pending',
    PASS_MASTERY: 'complete',
  },
  'mastery-pending': {
    PASS_MASTERY: 'complete',
  },
  complete: {},
})

export function transitionGate(currentState, event) {
  if (!GATE_STATES.includes(currentState)) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  const next = GATE_TRANSITIONS[currentState]?.[event]
  if (!next) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  return { ok: true, state: next }
}
