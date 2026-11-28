export const STAGE_ATTEMPT_STATES = Object.freeze([
  'draft',
  'submitted',
  'evaluating',
  'needs-revision',
  'review-required',
  'accepted',
  'rewarded',
])

export const STAGE_ATTEMPT_EVENTS = Object.freeze([
  'SUBMIT',
  'START_EVALUATION',
  'EVALUATION_NEEDS_REVISION',
  'EVALUATION_REVIEW_REQUIRED',
  'EVALUATION_ACCEPTED',
  'MANUAL_APPROVE',
  'MANUAL_REJECT',
  'AWARD_REWARD',
])

export const STAGE_ATTEMPT_TRANSITIONS = Object.freeze({
  draft: {
    SUBMIT: 'submitted',
  },
  submitted: {
    START_EVALUATION: 'evaluating',
  },
  evaluating: {
    EVALUATION_NEEDS_REVISION: 'needs-revision',
    EVALUATION_REVIEW_REQUIRED: 'review-required',
    EVALUATION_ACCEPTED: 'accepted',
  },
  'needs-revision': {
    SUBMIT: 'submitted',
  },
  'review-required': {
    MANUAL_APPROVE: 'accepted',
    MANUAL_REJECT: 'needs-revision',
  },
  accepted: {
    AWARD_REWARD: 'rewarded',
  },
  rewarded: {},
})

export const SEMANTIC_SUB_STATES = Object.freeze([
  'not-requested',
  'pending',
  'scored',
  'unavailable',
])

export const SEMANTIC_SUB_EVENTS = Object.freeze([
  'REQUEST_SEMANTIC',
  'SEMANTIC_SUCCESS',
  'SEMANTIC_FAILURE',
])

export const SEMANTIC_SUB_TRANSITIONS = Object.freeze({
  'not-requested': {
    REQUEST_SEMANTIC: 'pending',
  },
  pending: {
    SEMANTIC_SUCCESS: 'scored',
    SEMANTIC_FAILURE: 'unavailable',
  },
  scored: {},
  unavailable: {},
})

export function transitionStageAttempt(currentState, event) {
  if (!STAGE_ATTEMPT_STATES.includes(currentState)) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  const next = STAGE_ATTEMPT_TRANSITIONS[currentState]?.[event]
  if (!next) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  return { ok: true, state: next }
}

export function transitionSemanticSubState(currentState, event) {
  if (!SEMANTIC_SUB_STATES.includes(currentState)) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  const next = SEMANTIC_SUB_TRANSITIONS[currentState]?.[event]
  if (!next) {
    return { ok: false, error: 'INVALID_TRANSITION', state: currentState }
  }
  return { ok: true, state: next }
}
