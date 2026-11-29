/**
 * ALG-13 Semantic Judge Pure Module (UNWIRED).
 * Categorical table: thin (0.8), adequate (1.0), strong (1.2);
 * off-topic / copy-paste / injection -> needs-revision with no reward.
 * Fallback (missing/invalid semantic output) equals today's rewards exactly.
 *
 * NOTE ON SCHEMA FIELD NAMES:
 * 1. ALG-13 Spec (§5.4 in BACKEND_ALGORITHMS_SPEC.md) defines:
 *    { relevance, specificity, depth, application, confidence, onTopic, reasonCodes }
 * 2. B7 Contract (semanticContract.js) defines:
 *    { schemaVersion, action: { status, evidence }, requirements }
 * 3. The Semantic Judge accepts both ALG-13 canonical dimensions:
 *    - 'specificity' is normalized to / aliased with 'authenticity'
 *    - 'application' is normalized to / aliased with 'depth'
 *    - 'onTopic' is normalized boolean derived from category (false for off-topic/injection/copy-paste)
 */

export const SEMANTIC_JUDGE_VERSION = 'alg13-v1'
export const DEFAULT_FLOOR = 0.8
export const DEFAULT_CEILING = 1.2

export const ALLOWED_CATEGORIES = Object.freeze([
  'thin',
  'adequate',
  'strong',
  'off-topic',
  'copy-paste',
  'injection',
])

export const ALLOWED_REASON_CODES = Object.freeze([
  'ON_TOPIC',
  'OFF_TOPIC',
  'THIN_EFFORT',
  'COPY_PASTE',
  'INJECTION_DETECTED',
  'CLEAR_ACTION',
  'CLEAR_REFLECTION',
])

const ALLOWED_KEYS = new Set([
  'schemaVersion',
  'category',
  'relevance',
  'depth',
  'authenticity',
  'specificity',
  'application',
  'confidence',
  'onTopic',
  'reasonCodes',
])

const CATEGORY_SET = new Set(ALLOWED_CATEGORIES)
const REASON_SET = new Set(ALLOWED_REASON_CODES)
const DIFFICULTY_MUL = { gentle: 0.9, standard: 1, austere: 1.15 }

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function clamp(value, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return min
  return Math.min(max, Math.max(min, n))
}

export function clampUnit(value) {
  return clamp(value, 0, 1)
}

export function scaleXpBaseline(baseXp, difficulty = 'standard') {
  const base = Number.isFinite(Number(baseXp)) ? Math.max(0, Number(baseXp)) : 0
  const mul = Object.prototype.hasOwnProperty.call(DIFFICULTY_MUL, difficulty) ? DIFFICULTY_MUL[difficulty] : 1
  return Math.round(base * mul)
}

/**
 * Validates and clamps a semantic judge output object.
 * Rejects extra keys, wrong types, non-finite numbers, and unknown categories/reason codes.
 */
export function validateJudgeOutput(raw) {
  if (!isPlainObject(raw)) {
    return { valid: false, error: 'INVALID_OBJECT' }
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { valid: false, error: 'UNEXPECTED_FIELD' }
    }
  }
  if (raw.schemaVersion !== SEMANTIC_JUDGE_VERSION) {
    return { valid: false, error: 'INVALID_SCHEMA_VERSION' }
  }
  if (raw.category !== undefined && (typeof raw.category !== 'string' || !CATEGORY_SET.has(raw.category))) {
    return { valid: false, error: 'INVALID_CATEGORY' }
  }
  const depthVal = raw.depth !== undefined ? raw.depth : raw.application
  const authenticityVal = raw.authenticity !== undefined ? raw.authenticity : raw.specificity

  if (typeof raw.relevance !== 'number' || !Number.isFinite(raw.relevance)
    || typeof depthVal !== 'number' || !Number.isFinite(depthVal)
    || typeof authenticityVal !== 'number' || !Number.isFinite(authenticityVal)) {
    return { valid: false, error: 'INVALID_SCORE_FIELD' }
  }
  if (!Array.isArray(raw.reasonCodes)) {
    return { valid: false, error: 'INVALID_REASON_CODES' }
  }
  for (const code of raw.reasonCodes) {
    if (typeof code !== 'string' || !REASON_SET.has(code)) {
      return { valid: false, error: 'UNKNOWN_REASON_CODE' }
    }
  }

  const relevance = clampUnit(raw.relevance)
  const depth = clampUnit(depthVal)
  const authenticity = clampUnit(authenticityVal)
  const reasonCodes = [...new Set(raw.reasonCodes)]
  const category = raw.category || inferCategory({ relevance, depth, authenticity, reasonCodes })
  const onTopic = category !== 'off-topic' && category !== 'injection' && category !== 'copy-paste'

  return {
    valid: true,
    value: {
      schemaVersion: SEMANTIC_JUDGE_VERSION,
      category,
      relevance,
      depth,
      authenticity,
      specificity: authenticity,
      application: depth,
      onTopic,
      reasonCodes,
    },
  }
}

export function inferCategory({ relevance, depth, authenticity, reasonCodes = [] }) {
  if (reasonCodes.includes('INJECTION_DETECTED')) return 'injection'
  if (reasonCodes.includes('COPY_PASTE')) return 'copy-paste'
  if (reasonCodes.includes('OFF_TOPIC') || relevance < 0.3) return 'off-topic'
  const mean = (clampUnit(relevance) + clampUnit(depth) + clampUnit(authenticity)) / 3
  if (mean >= 0.8) return 'strong'
  if (mean >= 0.45) return 'adequate'
  return 'thin'
}

/**
 * Maps categorical judge result to verdict and multiplier.
 * thin -> floor (0.8), adequate -> 1.0, strong -> ceiling (1.2);
 * off-topic / copy-paste / injection -> needs-revision with 0 reward.
 */
export function resolveCategoryOutcome({
  category,
  floor = DEFAULT_FLOOR,
  ceiling = DEFAULT_CEILING,
} = {}) {
  const safeFloor = clamp(floor, 0.1, 1)
  const safeCeiling = clamp(ceiling, safeFloor, 2)

  switch (category) {
    case 'thin':
      return { verdict: 'accepted', qualityMul: safeFloor }
    case 'adequate':
      return { verdict: 'accepted', qualityMul: 1 }
    case 'strong':
      return { verdict: 'accepted', qualityMul: safeCeiling }
    case 'off-topic':
    case 'copy-paste':
    case 'injection':
      return { verdict: 'needs-revision', qualityMul: 0 }
    default:
      return { verdict: 'needs-revision', qualityMul: 0 }
  }
}

/**
 * Deterministic categorical combination (preserves structural score for diagnostics/metadata).
 */
export function combineScores({
  structuralScore = 0,
  semanticOutput,
} = {}) {
  const validation = validateJudgeOutput(semanticOutput)
  if (!validation.valid) {
    return { ok: false, error: validation.error }
  }
  const sScore = clampUnit(structuralScore)
  const { relevance, depth, authenticity, category, reasonCodes } = validation.value
  const semScore = clampUnit((relevance + depth + authenticity) / 3)

  return {
    ok: true,
    category,
    structuralScore: Math.round(sScore * 10000) / 10000,
    semanticScore: Math.round(semScore * 10000) / 10000,
    reasonCodes,
  }
}

/**
 * Pure reward computation with categorical ALG-13 table and exact fallback.
 * UNWIRED: not called by client or server progression paths.
 */
export function evaluateJudgeReward({
  baseXp,
  difficulty = 'standard',
  structuralScore = 0,
  semanticOutput = null,
  floor = DEFAULT_FLOOR,
  ceiling = DEFAULT_CEILING,
} = {}) {
  const baselineXp = scaleXpBaseline(baseXp, difficulty)
  const sScore = clampUnit(structuralScore)

  if (!semanticOutput) {
    return {
      verdict: 'accepted',
      xp: baselineXp,
      baselineXp,
      qualityMul: 1,
      structuralScore: Math.round(sScore * 10000) / 10000,
      fallback: true,
    }
  }

  const combined = combineScores({ structuralScore: sScore, semanticOutput })
  if (!combined.ok) {
    return {
      verdict: 'accepted',
      xp: baselineXp,
      baselineXp,
      qualityMul: 1,
      structuralScore: Math.round(sScore * 10000) / 10000,
      fallback: true,
      fallbackReason: combined.error,
    }
  }

  const { verdict, qualityMul } = resolveCategoryOutcome({
    category: combined.category,
    floor,
    ceiling,
  })
  const xp = verdict === 'accepted' ? Math.round(baselineXp * qualityMul) : 0

  return {
    verdict,
    category: combined.category,
    xp,
    baselineXp,
    qualityMul,
    structuralScore: combined.structuralScore,
    semanticScore: combined.semanticScore,
    fallback: false,
    reasonCodes: combined.reasonCodes,
  }
}
