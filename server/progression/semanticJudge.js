/**
 * ALG-13 Semantic Judge Pure Module (UNWIRED).
 * Preserves current rewards via fallback until D-17..D-19 are approved and A-R3 exists.
 */

export const SEMANTIC_JUDGE_VERSION = 'alg13-v1'
export const DEFAULT_FLOOR = 0.8
export const DEFAULT_CEILING = 1.2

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
  'relevance',
  'depth',
  'authenticity',
  'reasonCodes',
])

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
 * Rejects extra keys, wrong types, non-finite numbers, and unknown reason codes.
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
  for (const field of ['relevance', 'depth', 'authenticity']) {
    if (typeof raw[field] !== 'number' || !Number.isFinite(raw[field])) {
      return { valid: false, error: 'INVALID_SCORE_FIELD' }
    }
  }
  if (!Array.isArray(raw.reasonCodes)) {
    return { valid: false, error: 'INVALID_REASON_CODES' }
  }
  for (const code of raw.reasonCodes) {
    if (typeof code !== 'string' || !REASON_SET.has(code)) {
      return { valid: false, error: 'UNKNOWN_REASON_CODE' }
    }
  }

  return {
    valid: true,
    value: {
      schemaVersion: SEMANTIC_JUDGE_VERSION,
      relevance: clampUnit(raw.relevance),
      depth: clampUnit(raw.depth),
      authenticity: clampUnit(raw.authenticity),
      reasonCodes: [...new Set(raw.reasonCodes)],
    },
  }
}

/**
 * Deterministically combines structural score (0..1) and validated semantic output.
 */
export function combineScores({
  structuralScore,
  semanticOutput,
  structuralWeight = 0.7,
  semanticWeight = 0.3,
} = {}) {
  const validation = validateJudgeOutput(semanticOutput)
  if (!validation.valid) {
    return { ok: false, error: validation.error }
  }
  const sScore = clampUnit(structuralScore)
  const { relevance, depth, authenticity } = validation.value
  const semScore = clampUnit((relevance + depth + authenticity) / 3)
  const wStruct = Math.max(0, Number.isFinite(Number(structuralWeight)) ? Number(structuralWeight) : 0.7)
  const wSem = Math.max(0, Number.isFinite(Number(semanticWeight)) ? Number(semanticWeight) : 0.3)
  const totalWeight = wStruct + wSem || 1
  const combinedScore = clampUnit((sScore * wStruct + semScore * wSem) / totalWeight)

  return {
    ok: true,
    structuralScore: Math.round(sScore * 10000) / 10000,
    semanticScore: Math.round(semScore * 10000) / 10000,
    combinedScore: Math.round(combinedScore * 10000) / 10000,
    reasonCodes: validation.value.reasonCodes,
  }
}

/**
 * Maps a 0..1 combined score to [floor, ceiling] (default 0.8..1.2), clamped.
 */
export function computeQualityMultiplier({
  combinedScore,
  floor = DEFAULT_FLOOR,
  ceiling = DEFAULT_CEILING,
} = {}) {
  const safeFloor = clamp(floor, 0.1, 1)
  const safeCeiling = clamp(ceiling, safeFloor, 2)
  const score = clampUnit(combinedScore)
  const raw = safeFloor + score * (safeCeiling - safeFloor)
  return Math.round(clamp(raw, safeFloor, safeCeiling) * 10000) / 10000
}

/**
 * Pure reward computation with guaranteed fallback equal to today's rewards.
 * UNWIRED: not called by client or server progression paths.
 */
export function evaluateJudgeReward({
  baseXp,
  difficulty = 'standard',
  structuralScore = 0,
  semanticOutput = null,
  floor = DEFAULT_FLOOR,
  ceiling = DEFAULT_CEILING,
  structuralWeight = 0.7,
  semanticWeight = 0.3,
} = {}) {
  const baselineXp = scaleXpBaseline(baseXp, difficulty)
  const sScore = clampUnit(structuralScore)

  if (!semanticOutput) {
    return {
      xp: baselineXp,
      baselineXp,
      qualityMul: 1,
      combinedScore: Math.round(sScore * 10000) / 10000,
      fallback: true,
    }
  }

  const combined = combineScores({
    structuralScore: sScore,
    semanticOutput,
    structuralWeight,
    semanticWeight,
  })

  if (!combined.ok) {
    return {
      xp: baselineXp,
      baselineXp,
      qualityMul: 1,
      combinedScore: Math.round(sScore * 10000) / 10000,
      fallback: true,
      fallbackReason: combined.error,
    }
  }

  const qualityMul = computeQualityMultiplier({
    combinedScore: combined.combinedScore,
    floor,
    ceiling,
  })
  const xp = Math.round(baselineXp * qualityMul)

  return {
    xp,
    baselineXp,
    qualityMul,
    combinedScore: combined.combinedScore,
    fallback: false,
    reasonCodes: combined.reasonCodes,
  }
}
