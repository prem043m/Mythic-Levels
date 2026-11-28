import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  STATE_MACHINES,
  ACCOUNT_STATES,
  ACCOUNT_EVENTS,
  ACCOUNT_TRANSITIONS,
  transitionAccount,
  STAGE_ATTEMPT_STATES,
  STAGE_ATTEMPT_EVENTS,
  STAGE_ATTEMPT_TRANSITIONS,
  transitionStageAttempt,
  GATE_STATES,
  GATE_EVENTS,
  GATE_TRANSITIONS,
  transitionGate,
  DAILY_QUEST_STATES,
  DAILY_QUEST_EVENTS,
  DAILY_QUEST_TRANSITIONS,
  transitionDailyQuest,
  COMMITMENT_STATES,
  COMMITMENT_EVENTS,
  COMMITMENT_TRANSITIONS,
  transitionCommitment,
  RITUAL_STATES,
  RITUAL_EVENTS,
  RITUAL_TRANSITIONS,
  transitionRitual,
} from './domain/stateMachines/index.js'

function runEveryPairTest({ states, events, transitions, transition, name }) {
  let allowedCount = 0
  let rejectedCount = 0

  for (const state of states) {
    for (const event of events) {
      const expectedNext = transitions[state]?.[event]
      const result = transition(state, event)

      if (expectedNext) {
        allowedCount += 1
        assert.equal(result.ok, true, `Expected (${state}, ${event}) to succeed in ${name}`)
        assert.equal(result.state, expectedNext, `Expected (${state}, ${event}) -> ${expectedNext} in ${name}`)
      } else {
        rejectedCount += 1
        assert.equal(result.ok, false, `Expected (${state}, ${event}) to be rejected in ${name}`)
        assert.equal(result.error, 'INVALID_TRANSITION', `Expected INVALID_TRANSITION for (${state}, ${event}) in ${name}`)
        assert.equal(result.state, state, `State should remain unchanged for rejected transition (${state}, ${event}) in ${name}`)
      }
    }
  }

  // Also verify that unknown states or unknown events are safely rejected
  const unknownStateRes = transition('UNKNOWN_STATE', events[0])
  assert.equal(unknownStateRes.ok, false)
  assert.equal(unknownStateRes.error, 'INVALID_TRANSITION')

  const unknownEventRes = transition(states[0], 'UNKNOWN_EVENT')
  assert.equal(unknownEventRes.ok, false)
  assert.equal(unknownEventRes.error, 'INVALID_TRANSITION')

  return { allowedCount, rejectedCount, totalPairs: states.length * events.length }
}

test('PROOF[P-ARCH-01] modules do not import each other repos or browser code', () => {
  const modulesDir = path.resolve(process.cwd(), 'server/modules')
  if (!fs.existsSync(modulesDir)) return

  const walkSync = (dir) => {
    let files = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) files = files.concat(walkSync(full))
      else if (entry.name.endsWith('.js')) files.push(full)
    }
    return files
  }

  const jsFiles = walkSync(modulesDir)
  for (const f of jsFiles) {
    const content = fs.readFileSync(f, 'utf8')
    // No cross-module repo imports
    assert.equal(
      /(from ['"]\.\.\/\.\.\/modules\/(?!.*(?:\/domain\/|\/routes\.js)).*repo['"])/i.test(content),
      false,
      `Illegal cross-module repo import in ${f}`,
    )
    // No browser imports in domain files
    if (f.includes(`${path.sep}domain${path.sep}`)) {
      assert.equal(/from ['"]react['"]/i.test(content), false, `Domain file ${f} imports React`)
      assert.equal(/from ['"]zustand['"]/i.test(content), false, `Domain file ${f} imports Zustand`)
      assert.equal(/from ['"]@\/components/i.test(content), false, `Domain file ${f} imports UI components`)
    }
  }
})

test('PROOF[P-ARCH-02] no Date.now() or new Date() in domain/', () => {
  const modulesDir = path.resolve(process.cwd(), 'server/modules')
  const walkSync = (dir) => {
    let files = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) files = files.concat(walkSync(full))
      else if (entry.name.endsWith('.js')) files.push(full)
    }
    return files
  }

  const jsFiles = walkSync(modulesDir).filter((f) => f.includes(`${path.sep}domain${path.sep}`))
  for (const f of jsFiles) {
    const content = fs.readFileSync(f, 'utf8')
    assert.equal(
      content.includes('Date.now()'),
      false,
      `Forbidden Date.now() found in domain file ${f}`,
    )
    assert.equal(
      content.includes('new Date('),
      false,
      `Forbidden new Date() found in domain file ${f}`,
    )
  }
})

test('PROOF[P-SM-01] Account machine: generated every-pair transition test', () => {
  const res = runEveryPairTest({
    states: ACCOUNT_STATES,
    events: ACCOUNT_EVENTS,
    transitions: ACCOUNT_TRANSITIONS,
    transition: transitionAccount,
    name: 'AccountMachine',
  })
  assert.ok(res.allowedCount > 0)
  assert.ok(res.rejectedCount > 0)
  assert.equal(res.totalPairs, ACCOUNT_STATES.length * ACCOUNT_EVENTS.length)
})

test('PROOF[P-SM-02] Stage attempt machine: generated every-pair transition test', () => {
  const res = runEveryPairTest({
    states: STAGE_ATTEMPT_STATES,
    events: STAGE_ATTEMPT_EVENTS,
    transitions: STAGE_ATTEMPT_TRANSITIONS,
    transition: transitionStageAttempt,
    name: 'StageAttemptMachine',
  })
  assert.ok(res.allowedCount > 0)
  assert.ok(res.rejectedCount > 0)
  assert.equal(res.totalPairs, STAGE_ATTEMPT_STATES.length * STAGE_ATTEMPT_EVENTS.length)
})

test('PROOF[P-SM-03] Gate machine: generated every-pair transition test', () => {
  const res = runEveryPairTest({
    states: GATE_STATES,
    events: GATE_EVENTS,
    transitions: GATE_TRANSITIONS,
    transition: transitionGate,
    name: 'GateMachine',
  })
  assert.ok(res.allowedCount > 0)
  assert.ok(res.rejectedCount > 0)
  assert.equal(res.totalPairs, GATE_STATES.length * GATE_EVENTS.length)
})

test('PROOF[P-SM-04] Daily quest machine: generated every-pair transition test', () => {
  const res = runEveryPairTest({
    states: DAILY_QUEST_STATES,
    events: DAILY_QUEST_EVENTS,
    transitions: DAILY_QUEST_TRANSITIONS,
    transition: transitionDailyQuest,
    name: 'DailyQuestMachine',
  })
  assert.ok(res.allowedCount > 0)
  assert.ok(res.rejectedCount > 0)
  assert.equal(res.totalPairs, DAILY_QUEST_STATES.length * DAILY_QUEST_EVENTS.length)
})

test('PROOF[P-SM-05] Commitment machine: generated every-pair transition test', () => {
  const res = runEveryPairTest({
    states: COMMITMENT_STATES,
    events: COMMITMENT_EVENTS,
    transitions: COMMITMENT_TRANSITIONS,
    transition: transitionCommitment,
    name: 'CommitmentMachine',
  })
  assert.ok(res.allowedCount > 0)
  assert.ok(res.rejectedCount > 0)
  assert.equal(res.totalPairs, COMMITMENT_STATES.length * COMMITMENT_EVENTS.length)
})

test('PROOF[P-SM-06] Ritual machine: generated every-pair transition test', () => {
  const res = runEveryPairTest({
    states: RITUAL_STATES,
    events: RITUAL_EVENTS,
    transitions: RITUAL_TRANSITIONS,
    transition: transitionRitual,
    name: 'RitualMachine',
  })
  assert.ok(res.allowedCount > 0)
  assert.ok(res.rejectedCount > 0)
  assert.equal(res.totalPairs, RITUAL_STATES.length * RITUAL_EVENTS.length)
})
