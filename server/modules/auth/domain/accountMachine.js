export const ACCOUNT_STATES = Object.freeze([
  'registered',
  'verified',
  'reset-requested',
  'reset-done',
])

export const ACCOUNT_EVENTS = Object.freeze([
  'VERIFY',
  'REQUEST_RESET',
  'COMPLETE_RESET',
])

export const ACCOUNT_TRANSITIONS = Object.freeze({
  registered: {
    VERIFY: 'verified',
    REQUEST_RESET: 'reset-requested',
  },
  verified: {
    REQUEST_RESET: 'reset-requested',
  },
  'reset-requested': {
    COMPLETE_RESET: 'reset-done',
    REQUEST_RESET: 'reset-requested',
  },
  'reset-done': {
    VERIFY: 'verified',
    REQUEST_RESET: 'reset-requested',
  },
})

export function transitionAccount(currentState, event) {
  if (!ACCOUNT_STATES.includes(currentState)) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  const next = ACCOUNT_TRANSITIONS[currentState]?.[event]
  if (!next) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  return { ok: true, state: next }
}
