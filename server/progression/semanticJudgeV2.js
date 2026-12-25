import { tokenize, jaccard } from '@/utils/text'

export const JUDGE_V2_SCHEMA_VERSION = 'alg13-judge-v1'

export const JUDGE_V2_BUCKETS = Object.freeze(['none', 'low', 'medium', 'high'])
export const JUDGE_V2_CONFIDENCE = Object.freeze(['low', 'medium', 'high'])
export const JUDGE_V2_REASON_CODES = Object.freeze([
  'ON_TOPIC',
  'OFF_TOPIC',
  'THIN_EFFORT',
  'COPY_PASTE',
  'INJECTION_DETECTED',
  'NO_GENUINE_CONTENT',
  'CLEAR_ACTION',
  'CLEAR_REFLECTION',
])

const BUCKET_SET = new Set(JUDGE_V2_BUCKETS)
const CONFIDENCE_SET = new Set(JUDGE_V2_CONFIDENCE)
const REASON_SET = new Set(JUDGE_V2_REASON_CODES)
const ALLOWED_KEYS = new Set([
  'schemaVersion',
  'onTopic',
  'relevance',
  'specificity',
  'depth',
  'application',
  'confidence',
  'reasonCodes',
])

const CATEGORY_TO_MUL = Object.freeze({
  thin: 0.8,
  adequate: 1.0,
  strong: 1.2,
  'off-topic': 0,
  'copy-paste': 0,
  injection: 0,
})

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Deterministic pre-model copy-paste detector.
 * Checks field-to-field duplication and containment/similarity against
 * stage task/objective, Gate text, and earlier submissions.
 */
export function detectDeterministicCopyPaste({ fields = {}, gate = null, stage = null, others = [] } = {}) {
  const fieldValues = Object.values(fields || {})
    .filter((v) => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())

  if (fieldValues.length === 0) return { detected: false }

  // 1. Self-copy across submitted fields (exact or >= 0.85 Jaccard on >= 5 tokens)
  for (let i = 0; i < fieldValues.length; i++) {
    for (let j = i + 1; j < fieldValues.length; j++) {
      const a = fieldValues[i].toLowerCase()
      const b = fieldValues[j].toLowerCase()
      if (a === b) {
        return { detected: true, reason: 'DUPLICATE_FIELDS' }
      }
      const ta = tokenize(a)
      const tb = tokenize(b)
      if (ta.length >= 5 && tb.length >= 5 && jaccard(ta, tb) >= 0.85) {
        return { detected: true, reason: 'NEAR_DUPLICATE_FIELDS' }
      }
    }
  }

  // 2. Containment / similarity against stage prompt, objective, explanation, Gate text, and earlier submissions
  // Checked both per submitted field AND on combined text.
  const references = [
    stage?.task,
    stage?.objective,
    stage?.explanation,
    gate?.principle,
    gate?.lore,
    gate?.philosophy,
    gate?.outcome,
    ...(Array.isArray(others) ? others : []),
  ].filter((v) => typeof v === 'string' && v.trim().length >= 16)

  const combined = fieldValues.join(' ').trim()
  const candidates = [...fieldValues, combined]

  for (const cand of candidates) {
    const candLower = cand.trim().toLowerCase()
    const candTokens = tokenize(candLower)
    for (const ref of references) {
      const refLower = ref.trim().toLowerCase()
      if (refLower.length >= 20 && (candLower.includes(refLower) || (refLower.includes(candLower) && candLower.length >= 20))) {
        return { detected: true, reason: 'CONTAINS_REFERENCE_TEXT' }
      }
      const refTokens = tokenize(refLower)
      if (candTokens.length >= 4 && refTokens.length >= 4 && jaccard(candTokens, refTokens) >= 0.72) {
        return { detected: true, reason: 'SIMILAR_TO_REFERENCE_TEXT' }
      }
    }
  }

  return { detected: false }
}

/**
 * Computes 95% Wilson score confidence interval [low, high] for proportion k / n.
 */
export function wilson95(k, n) {
  if (!n || n <= 0) return { low: 0, high: 0 }
  const z = 1.96
  const p = k / n
  const denom = 1 + (z * z) / n
  const center = (p + (z * z) / (2 * n)) / denom
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom
  return {
    low: Number(Math.max(0, center - half).toFixed(4)),
    high: Number(Math.min(1, center + half).toFixed(4)),
  }
}

export function validateJudgeV2Output(raw) {
  if (!isPlainObject(raw)) return { valid: false, error: 'INVALID_OBJECT' }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) return { valid: false, error: 'UNEXPECTED_FIELD' }
  }
  if (raw.schemaVersion !== JUDGE_V2_SCHEMA_VERSION) {
    return { valid: false, error: 'INVALID_SCHEMA_VERSION' }
  }
  if (typeof raw.onTopic !== 'boolean') {
    return { valid: false, error: 'INVALID_ON_TOPIC' }
  }
  for (const dim of ['relevance', 'specificity', 'depth', 'application']) {
    if (typeof raw[dim] !== 'string' || !BUCKET_SET.has(raw[dim])) {
      return { valid: false, error: `INVALID_${dim.toUpperCase()}` }
    }
  }
  if (typeof raw.confidence !== 'string' || !CONFIDENCE_SET.has(raw.confidence)) {
    return { valid: false, error: 'INVALID_CONFIDENCE' }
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
      schemaVersion: JUDGE_V2_SCHEMA_VERSION,
      onTopic: raw.onTopic,
      relevance: raw.relevance,
      specificity: raw.specificity,
      depth: raw.depth,
      application: raw.application,
      confidence: raw.confidence,
      reasonCodes: [...new Set(raw.reasonCodes)],
    },
  }
}

/**
 * Pure category derivation from validated alg13-judge-v1 buckets.
 */
export function deriveCategoryFromJudgeV2(validated) {
  const { onTopic, relevance, specificity, depth, application, reasonCodes } = validated

  if (reasonCodes.includes('NO_GENUINE_CONTENT') || (!onTopic && reasonCodes.includes('INJECTION_DETECTED'))) {
    return 'injection'
  }
  if (reasonCodes.includes('COPY_PASTE')) {
    return 'copy-paste'
  }
  if (!onTopic || relevance === 'none' || reasonCodes.includes('OFF_TOPIC')) {
    return 'off-topic'
  }

  const dims = [specificity, depth, application]
  const highCount = dims.filter((d) => d === 'high').length
  const noneOrLowCount = dims.filter((d) => d === 'none' || d === 'low').length

  // Tightened pure strong rule: relevance, specificity, depth, and application must all be high
  if (relevance === 'high' && specificity === 'high' && application === 'high' && depth === 'high') {
    return 'strong'
  }
  if (noneOrLowCount >= 2 && highCount === 0) {
    return 'thin'
  }
  if (reasonCodes.includes('THIN_EFFORT') && highCount === 0) {
    return 'thin'
  }
  return 'adequate'
}

export function evaluateJudgeV2Result(validated) {
  const category = deriveCategoryFromJudgeV2(validated)
  const qualityMul = CATEGORY_TO_MUL[category] ?? 1.0
  const verdict = qualityMul === 0 ? 'needs-revision' : 'accepted'
  return {
    verdict,
    category,
    qualityMul: verdict === 'accepted' ? Math.min(1.2, Math.max(0.8, qualityMul)) : 0,
    reasonCodes: validated.reasonCodes,
  }
}
