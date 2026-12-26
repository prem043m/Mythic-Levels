import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeRewardsFromRubric,
  scoreDeterministicFallback,
  scoreFromJudgeV2,
  tierFromScore,
} from './modules/progression/scoring.js'

test('scoring: tierFromScore maps boundaries accurately', () => {
  assert.deepEqual(tierFromScore(44), { verdict: 'revise', tier: 'none', multiplier: 0 })
  assert.deepEqual(tierFromScore(45), { verdict: 'accepted', tier: 'bronze', multiplier: 0.65 })
  assert.deepEqual(tierFromScore(64), { verdict: 'accepted', tier: 'bronze', multiplier: 0.65 })
  assert.deepEqual(tierFromScore(65), { verdict: 'accepted', tier: 'silver', multiplier: 1.0 })
  assert.deepEqual(tierFromScore(79), { verdict: 'accepted', tier: 'silver', multiplier: 1.0 })
  assert.deepEqual(tierFromScore(80), { verdict: 'accepted', tier: 'gold', multiplier: 1.35 })
  assert.deepEqual(tierFromScore(91), { verdict: 'accepted', tier: 'gold', multiplier: 1.35 })
  assert.deepEqual(tierFromScore(92), { verdict: 'accepted', tier: 'mythic', multiplier: 1.6 })
})

test('scoring: low-effort / vague input returns revise with 0 XP and actionable missing feedback', () => {
  const res = scoreDeterministicFallback({
    fields: { reflection: 'did it' },
    baseRewards: { xp: 20, cp: 2, ap: 4 },
    baseAttributes: { awareness: 1, focus: 1 },
  })

  assert.equal(res.verdict, 'revise')
  assert.equal(res.tier, 'none')
  assert.equal(res.multiplier, 0)
  assert.ok(res.overallScore < 45)
  assert.equal(res.rewards.xp, 0)
  assert.deepEqual(res.rewards.attributes, {})
  assert.equal(res.rewards.resources.ap, 0)
  assert.ok(res.feedback.missing.length > 0)
})

test('scoring: high-depth concrete input yields gold/mythic with scaled XP and attribute gains', () => {
  const res = computeRewardsFromRubric({
    dimensions: { specificity: 94, alignment: 92, honesty: 90, depth: 95 },
    baseRewards: { xp: 20, cp: 2, ap: 4 },
    baseAttributes: { awareness: 2, focus: 1, discipline: 1 },
    difficulty: 'standard',
  })

  assert.equal(res.verdict, 'accepted')
  assert.equal(res.tier, 'mythic')
  assert.equal(res.multiplier, 1.6)
  assert.ok(res.overallScore >= 92)
  assert.equal(res.rewards.xp, 32)
  assert.equal(res.rewards.attributes.awareness, 3)
  assert.equal(res.rewards.resources.ap, 6)
  assert.ok(res.feedback.summary.length > 0)
  assert.ok(res.feedback.strengths.length > 0)
})

test('scoring: deterministic fallback returns identical schema contract to semantic scoring', () => {
  const semantic = scoreFromJudgeV2(
    {
      schemaVersion: 'alg13-judge-v1',
      onTopic: true,
      relevance: 'high',
      specificity: 'high',
      depth: 'high',
      application: 'high',
      confidence: 'high',
      reasonCodes: ['ON_TOPIC', 'CLEAR_ACTION'],
    },
    {
      baseRewards: { xp: 20, cp: 2, ap: 4 },
      baseAttributes: { awareness: 1, focus: 1 },
    },
  )

  const fallback = scoreDeterministicFallback({
    fields: {
      situation: 'At my desk this morning at 8am with notifications silenced.',
      action: 'I placed my phone in another room and held focus on the observation task for 25 minutes.',
      reflection: 'I noticed the urge to switch tabs when stuck, paused to breathe, and realized visual cues were my main trigger.',
    },
    baseRewards: { xp: 20, cp: 2, ap: 4 },
    baseAttributes: { awareness: 1, focus: 1 },
  })

  assert.deepEqual(Object.keys(semantic).sort(), Object.keys(fallback).sort())
  assert.deepEqual(Object.keys(semantic.dimensions).sort(), ['alignment', 'depth', 'honesty', 'specificity'])
  assert.deepEqual(Object.keys(fallback.dimensions).sort(), ['alignment', 'depth', 'honesty', 'specificity'])
  assert.deepEqual(Object.keys(semantic.feedback).sort(), ['missing', 'strengths', 'summary'])
  assert.deepEqual(Object.keys(fallback.feedback).sort(), ['missing', 'strengths', 'summary'])
  assert.deepEqual(Object.keys(semantic.rewards).sort(), ['attributes', 'resources', 'xp'])
  assert.deepEqual(Object.keys(fallback.rewards).sort(), ['attributes', 'resources', 'xp'])
})

test('scoring: scoreDeterministicFallback with forceRevise: true caps overallScore < 45 and returns revise with 0 XP', () => {
  const res = scoreDeterministicFallback({
    fields: {
      situation: 'At my desk this morning.',
      action: 'Tried to focus for a bit on my work.',
      reflection: 'It was okay and I noticed some distraction.',
    },
    baseRewards: { xp: 20, cp: 2, ap: 4 },
    baseAttributes: { awareness: 1, focus: 1 },
    forceRevise: true,
  })

  assert.equal(res.verdict, 'revise')
  assert.equal(res.tier, 'none')
  assert.equal(res.multiplier, 0)
  assert.equal(res.rewards.xp, 0)
  assert.ok(res.overallScore < 45, `expected overallScore < 45, got ${res.overallScore}`)
})
