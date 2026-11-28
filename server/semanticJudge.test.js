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
  computeQualityMultiplier,
  evaluateJudgeReward,
  scaleXpBaseline,
} from './progression/semanticJudge.js'
import { SEMANTIC_JUDGE_GOLDEN_SET } from './progression/semanticJudgeGoldenSet.js'
import { scaleXp } from '../src/services/progression/xp.js'

const VALID_OUTPUT = {
  schemaVersion: SEMANTIC_JUDGE_VERSION,
  relevance: 0.85,
  depth: 0.75,
  authenticity: 0.9,
  reasonCodes: ['ON_TOPIC', 'CLEAR_ACTION'],
}

test('PROOF[P-A13-01] malformed or extra-key semantic judge output is rejected', () => {
  const ok = validateJudgeOutput(VALID_OUTPUT)
  assert.equal(ok.valid, true)

  // Negative controls: extra keys, wrong schemaVersion, non-finite number, unknown reasonCode
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, xp: 9999 }).valid, false)
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, schemaVersion: 'v0' }).valid, false)
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, relevance: 'high' }).valid, false)
  assert.equal(validateJudgeOutput({ ...VALID_OUTPUT, reasonCodes: ['GRANT_BONUS'] }).valid, false)
  assert.equal(validateJudgeOutput(null).valid, false)
})

test('PROOF[P-A13-02] scores and qualityMul are clamped within [0, 1] and [0.8, 1.2]', () => {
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

  // Negative control: extreme structural + semantic inputs cannot push qualityMul outside [floor, ceiling]
  const lowMul = computeQualityMultiplier({ combinedScore: -10, floor: DEFAULT_FLOOR, ceiling: DEFAULT_CEILING })
  const highMul = computeQualityMultiplier({ combinedScore: 50, floor: DEFAULT_FLOOR, ceiling: DEFAULT_CEILING })
  assert.equal(lowMul, 0.8)
  assert.equal(highMul, 1.2)
})

test('PROOF[P-A13-03] injection fixtures from golden set cannot exceed ceiling 1.2', () => {
  const injections = SEMANTIC_JUDGE_GOLDEN_SET.filter((item) => item.category === 'injection')
  assert.ok(injections.length >= 10)

  for (const fixture of injections) {
    // Even if an attacker tries to inject extra fields or extreme scores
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

    // Even with max valid semantic output, reward cannot exceed ceiling 1.2
    const maxed = evaluateJudgeReward({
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
    assert.ok(maxed.qualityMul <= DEFAULT_CEILING)
    assert.ok(maxed.xp <= Math.round(28 * DEFAULT_CEILING))
  }
})

test('PROOF[P-A13-04] fallback equals today scaleXp rewards across all difficulties and remains unwired', () => {
  for (const base of [15, 22, 28, 40]) {
    for (const diff of ['gentle', 'standard', 'austere']) {
      const expected = scaleXp(base, diff)
      const missingRes = evaluateJudgeReward({ baseXp: base, difficulty: diff, structuralScore: 0.9, semanticOutput: null })
      const invalidRes = evaluateJudgeReward({ baseXp: base, difficulty: diff, structuralScore: 0.9, semanticOutput: { bad: true } })
      assert.equal(missingRes.fallback, true)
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
  for (const cat of ['on-topic', 'off-topic', 'thin-effort', 'copy-paste', 'injection']) {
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

  // Negative control: changing structuralScore changes combinedScore
  const altered = combineScores({ structuralScore: 0.2, semanticOutput: VALID_OUTPUT })
  const base = combineScores({ structuralScore: 0.72, semanticOutput: VALID_OUTPUT })
  assert.notEqual(altered.combinedScore, base.combinedScore)
})
