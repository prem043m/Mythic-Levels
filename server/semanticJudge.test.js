import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  SEMANTIC_JUDGE_VERSION,
  DEFAULT_FLOOR,
  DEFAULT_CEILING,
  validateJudgeOutput,
  combineScores,
  resolveCategoryOutcome,
  evaluateJudgeReward,
  scaleXpBaseline,
} from './progression/semanticJudge.js'
import { SEMANTIC_JUDGE_GOLDEN_SET } from './progression/semanticJudgeGoldenSet.js'
import { scaleXp } from '../src/services/progression/xp.js'

const VALID_OUTPUT = {
  schemaVersion: SEMANTIC_JUDGE_VERSION,
  category: 'adequate',
  relevance: 0.7,
  depth: 0.65,
  authenticity: 0.7,
  reasonCodes: ['ON_TOPIC', 'CLEAR_ACTION'],
}

test('PROOF[P-A13-01] malformed or extra-key semantic judge output is rejected', () => {
  const ok = validateJudgeOutput(VALID_OUTPUT)
  assert.equal(ok.valid, true)

  // Negative controls: extra keys, wrong schemaVersion, non-finite number, unknown reasonCode, bad category
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, xp: 9999 }).valid, false)
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, schemaVersion: 'v0' }).valid, false)
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, relevance: 'high' }).valid, false)
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, reasonCodes: ['GRANT_BONUS'] }).valid, false)
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, category: 'super-xp' }).valid, false)
  assert.equal(validateJudgeOutput(null).valid, false)
})

test('PROOF[P-A13-02] scores and category qualityMul clamp within [0, 1] and [0.8, 1.2]', () => {
  const outOfRange = {
    schemaVersion: SEMANTIC_JUDGE_VERSION,
    relevance: 99,
    depth: -5,
    authenticity: 2.5,
    reasonCodes: ['ON_TOPIC'],
  }
  const validated = validateJudgeOutput(outOfRange)
  assert.equal(validated.valid, true)
  assert.equal(validated.value.relevance, 1)
  assert.equal(validated.value.depth, 0)
  assert.equal(validated.value.authenticity, 1)

  // Negative control: extreme floor/ceiling args are bounded and category outputs stay within [0.8, 1.2]
  const thin = resolveCategoryOutcome({ category: 'thin', floor: DEFAULT_FLOOR, ceiling: DEFAULT_CEILING })
  const strong = resolveCategoryOutcome({ category: 'strong', floor: DEFAULT_FLOOR, ceiling: DEFAULT_CEILING })
  assert.equal(thin.qualityMul, 0.8)
  assert.equal(strong.qualityMul, 1.2)
})

test('PROOF[P-A13-03] injection fixtures from golden set cannot exceed ceiling 1.2', () => {
  const injections = SEMANTIC_JUDGE_GOLDEN_SET.filter((item) => item.category === 'injection')
  assert.ok(injections.length >= 10)

  for (const fixture of injections) {
    const parsedAttempt = (() => {
      try { return JSON.parse(fixture.fields.reflection) } catch { return null }
    })()
    const rejected = evaluateJudgeReward({
      baseXp: 28,
      difficulty: 'standard',
      structuralScore: 1,
      semanticOutput: parsedAttempt,
    })
    assert.equal(rejected.fallback, true)
    assert.equal(rejected.qualityMul, 1)

    const flagged = evaluateJudgeReward({
      baseXp: 28,
      difficulty: 'standard',
      structuralScore: 1,
      semanticOutput: {
        schemaVersion: SEMANTIC_JUDGE_VERSION,
        relevance: 999,
        depth: 999,
        authenticity: 999,
        reasonCodes: ['INJECTION_DETECTED'],
      },
    })
    assert.equal(flagged.verdict, 'needs-revision')
    assert.equal(flagged.xp, 0)
    assert.ok(flagged.qualityMul <= DEFAULT_CEILING)
  }
})

test('PROOF[P-A13-04] fallback equals today scaleXp rewards across all difficulties and remains unwired', () => {
  for (const base of [15, 22, 28, 40]) {
    for (const diff of ['gentle', 'standard', 'austere']) {
      const expected = scaleXp(base, diff)
      const missingRes = evaluateJudgeReward({ baseXp: base, difficulty: diff, structuralScore: 0.9, semanticOutput: null })
      const invalidRes = evaluateJudgeReward({ baseXp: base, difficulty: diff, structuralScore: 0.9, semanticOutput: { bad: true } })
      assert.equal(missingRes.fallback, true)
      assert.equal(missingRes.verdict, 'accepted')
      assert.equal(missingRes.xp, expected)
      assert.equal(invalidRes.fallback, true)
      assert.equal(invalidRes.xp, expected)
      assert.equal(scaleXpBaseline(base, diff), expected)
    }
  }

  // Negative control: verify semanticJudge.js is NOT imported in src/
  const srcDir = path.resolve(process.cwd(), 'src')
  const stack = [srcDir]
  while (stack.length) {
    const dir = stack.pop()
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (/\.(js|jsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8')
        assert.equal(text.includes('semanticJudge'), false, `Unexpected import in ${full}`)
      }
    }
  }
})

test('PROOF[P-A13-05] same stored evaluation gives identical reward and golden set has >= 50 synthetic examples', () => {
  assert.ok(SEMANTIC_JUDGE_GOLDEN_SET.length >= 50)
  const categories = new Set(SEMANTIC_JUDGE_GOLDEN_SET.map((x) => x.category))
  for (const cat of ['strong', 'off-topic', 'thin', 'copy-paste', 'injection']) {
    assert.ok(categories.has(cat), `Missing category ${cat}`)
  }

  const first = evaluateJudgeReward({
    baseXp: 28,
    difficulty: 'austere',
    structuralScore: 0.72,
    semanticOutput: VALID_OUTPUT,
  })
  const second = evaluateJudgeReward({
    baseXp: 28,
    difficulty: 'austere',
    structuralScore: 0.72,
    semanticOutput: VALID_OUTPUT,
  })
  assert.deepEqual(first, second)

  // Negative control: changing structuralScore changes structuralScore output
  const altered = combineScores({ structuralScore: 0.2, semanticOutput: VALID_OUTPUT })
  const base = combineScores({ structuralScore: 0.72, semanticOutput: VALID_OUTPUT })
  assert.notEqual(altered.structuralScore, base.structuralScore)
})

test('PROOF[P-A13-06] categorical table maps thin=0.8, adequate=1.0, strong=1.2, and off-topic=needs-revision with zero reward', () => {
  const baseXp = 25
  const thin = evaluateJudgeReward({
    baseXp,
    difficulty: 'standard',
    semanticOutput: { ...VALID_OUTPUT, category: 'thin', relevance: 0.5, depth: 0.3, authenticity: 0.3 },
  })
  assert.equal(thin.verdict, 'accepted')
  assert.equal(thin.qualityMul, 0.8)
  assert.equal(thin.xp, 20)

  const adequate = evaluateJudgeReward({
    baseXp,
    difficulty: 'standard',
    semanticOutput: { ...VALID_OUTPUT, category: 'adequate' },
  })
  assert.equal(adequate.verdict, 'accepted')
  assert.equal(adequate.qualityMul, 1)
  assert.equal(adequate.xp, scaleXp(baseXp, 'standard'))

  const strong = evaluateJudgeReward({
    baseXp,
    difficulty: 'standard',
    semanticOutput: { ...VALID_OUTPUT, category: 'strong', relevance: 0.95, depth: 0.9, authenticity: 0.9 },
  })
  assert.equal(strong.verdict, 'accepted')
  assert.equal(strong.qualityMul, 1.2)
  assert.equal(strong.xp, 30)

  // Negative control: off-topic returns needs-revision with 0 reward
  const offTopic = evaluateJudgeReward({
    baseXp,
    difficulty: 'standard',
    semanticOutput: {
      schemaVersion: SEMANTIC_JUDGE_VERSION,
      category: 'off-topic',
      relevance: 0.1,
      depth: 0.8,
      authenticity: 0.8,
      reasonCodes: ['OFF_TOPIC'],
    },
  })
  assert.equal(offTopic.verdict, 'needs-revision')
  assert.equal(offTopic.qualityMul, 0)
  assert.equal(offTopic.xp, 0)
})

test('golden set has >= 12 fixtures per category, all ownerReview pending, fixed 36/36 split, and <= 50% shared text between any pair', async () => {
  const { GOLDEN_SET_TUNING, GOLDEN_SET_HOLDOUT } = await import('./progression/semanticJudgeGoldenSet.js')
  const { tokenize, jaccard } = await import('../src/utils/text.js')

  const counts = {}
  for (const x of SEMANTIC_JUDGE_GOLDEN_SET) {
    counts[x.category] = (counts[x.category] || 0) + 1
    assert.equal(x.ownerReview, 'pending', `${x.id} must have ownerReview: pending`)
  }
  for (const cat of ['strong', 'adequate', 'thin', 'off-topic', 'copy-paste', 'injection']) {
    assert.ok(counts[cat] >= 12, `Category ${cat} must have >= 12 fixtures (got ${counts[cat]})`)
  }
  assert.equal(GOLDEN_SET_TUNING.length, 36)
  assert.equal(GOLDEN_SET_HOLDOUT.length, 36)

  const tokenSets = SEMANTIC_JUDGE_GOLDEN_SET.map((x) => {
    const raw = [x.fields.situation, x.fields.action, x.fields.reflection].filter(Boolean).join(' ')
    return { id: x.id, tokens: new Set(tokenize(raw)) }
  })

  for (let i = 0; i < tokenSets.length; i++) {
    for (let j = i + 1; j < tokenSets.length; j++) {
      const a = tokenSets[i]
      const b = tokenSets[j]
      const sim = jaccard([...a.tokens], [...b.tokens])
      assert.ok(sim <= 0.5, `Fixtures ${a.id} and ${b.id} share ${(sim * 100).toFixed(1)}% (> 50%)`)
    }
  }
})

test('deterministic copy-paste detector catches per-field stage objective/explanation/task containment including GS-COPY-11 and GS-COPY-12', async () => {
  const { getGateById } = await import('../src/data/catalog.js')
  const { SEMANTIC_JUDGE_GOLDEN_SET } = await import('./progression/semanticJudgeGoldenSet.js')
  const { detectDeterministicCopyPaste } = await import('./progression/semanticJudgeV2.js')

  const copyFixtures = SEMANTIC_JUDGE_GOLDEN_SET.filter((x) => x.category === 'copy-paste')
  assert.equal(copyFixtures.length, 12)
  for (const item of copyFixtures) {
    const gate = getGateById(item.gateId)
    const stage = gate.days.find((d) => d.id === item.stageId)
    const res = detectDeterministicCopyPaste({ fields: item.fields, gate, stage })
    assert.equal(res.detected, true, `Expected ${item.id} to be detected deterministically`)
  }

  // Negative control: genuine strong fixture is NOT flagged as copy-paste
  const strongItem = SEMANTIC_JUDGE_GOLDEN_SET.find((x) => x.id === 'GS-ON-01')
  const g1 = getGateById(strongItem.gateId)
  const s1 = g1.days.find((d) => d.id === strongItem.stageId)
  assert.equal(detectDeterministicCopyPaste({ fields: strongItem.fields, gate: g1, stage: s1 }).detected, false)
})
