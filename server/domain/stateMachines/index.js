export * from '../../modules/auth/domain/accountMachine.js'
export * from '../../modules/commitments/domain/commitmentMachine.js'
export * from '../../modules/progression/domain/stageAttemptMachine.js'
export * from '../../modules/progression/domain/gateMachine.js'
export * from '../../modules/progression/domain/dailyQuestMachine.js'
export * from '../../modules/progression/domain/ritualMachine.js'

import { ACCOUNT_STATES, ACCOUNT_EVENTS, ACCOUNT_TRANSITIONS, transitionAccount } from '../../modules/auth/domain/accountMachine.js'
import { COMMITMENT_STATES, COMMITMENT_EVENTS, COMMITMENT_TRANSITIONS, transitionCommitment } from '../../modules/commitments/domain/commitmentMachine.js'
import { STAGE_ATTEMPT_STATES, STAGE_ATTEMPT_EVENTS, STAGE_ATTEMPT_TRANSITIONS, transitionStageAttempt } from '../../modules/progression/domain/stageAttemptMachine.js'
import { GATE_STATES, GATE_EVENTS, GATE_TRANSITIONS, transitionGate } from '../../modules/progression/domain/gateMachine.js'
import { DAILY_QUEST_STATES, DAILY_QUEST_EVENTS, DAILY_QUEST_TRANSITIONS, transitionDailyQuest } from '../../modules/progression/domain/dailyQuestMachine.js'
import { RITUAL_STATES, RITUAL_EVENTS, RITUAL_TRANSITIONS, transitionRitual } from '../../modules/progression/domain/ritualMachine.js'

export const STATE_MACHINES = Object.freeze({
  account: {
    id: 'account',
    name: 'Account Lifecycle',
    states: ACCOUNT_STATES,
    events: ACCOUNT_EVENTS,
    transitions: ACCOUNT_TRANSITIONS,
    transition: transitionAccount,
  },
  stageAttempt: {
    id: 'stageAttempt',
    name: 'Stage Attempt Submission',
    states: STAGE_ATTEMPT_STATES,
    events: STAGE_ATTEMPT_EVENTS,
    transitions: STAGE_ATTEMPT_TRANSITIONS,
    transition: transitionStageAttempt,
  },
  gate: {
    id: 'gate',
    name: 'Gate Progression',
    states: GATE_STATES,
    events: GATE_EVENTS,
    transitions: GATE_TRANSITIONS,
    transition: transitionGate,
  },
  dailyQuest: {
    id: 'dailyQuest',
    name: 'Daily Quest',
    states: DAILY_QUEST_STATES,
    events: DAILY_QUEST_EVENTS,
    transitions: DAILY_QUEST_TRANSITIONS,
    transition: transitionDailyQuest,
  },
  commitment: {
    id: 'commitment',
    name: 'Commitment Lifecycle',
    states: COMMITMENT_STATES,
    events: COMMITMENT_EVENTS,
    transitions: COMMITMENT_TRANSITIONS,
    transition: transitionCommitment,
  },
  ritual: {
    id: 'ritual',
    name: 'Ritual Sitting',
    states: RITUAL_STATES,
    events: RITUAL_EVENTS,
    transitions: RITUAL_TRANSITIONS,
    transition: transitionRitual,
  },
})
