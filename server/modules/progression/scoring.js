import { scaleXp } from '@/services/progression/xp'

export const RUBRIC_WEIGHTS = Object.freeze({
  specificity: 0.3,
  alignment: 0.25,
  honesty: 0.2,
  depth: 0.25,
})

export const TIER_TABLE = Object.freeze([
  { min: 92, verdict: 'accepted', tier: 'mythic', multiplier: 1.6 },
  { min: 80, verdict: 'accepted', tier: 'gold', multiplier: 1.35 },
  { min: 65, verdict: 'accepted', tier: 'silver', multiplier: 1.0 },
  { min: 45, verdict: 'accepted', tier: 'bronze', multiplier: 0.65 },
  { min: 0, verdict: 'revise', tier: 'none', multiplier: 0 },
])

function clampScore(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

export function normalizeRubricDimensions(dimensions = {}) {
  return {
    specificity: clampScore(dimensions.specificity),
    alignment: clampScore(dimensions.alignment),
    honesty: clampScore(dimensions.honesty),
    depth: clampScore(dimensions.depth),
  }
}

export function computeOverallScore(dimensions) {
  const d = normalizeRubricDimensions(dimensions)
  return clampScore(
    d.specificity * RUBRIC_WEIGHTS.specificity
      + d.alignment * RUBRIC_WEIGHTS.alignment
      + d.honesty * RUBRIC_WEIGHTS.honesty
      + d.depth * RUBRIC_WEIGHTS.depth,
  )
}

export function tierFromScore(overallScore, { forceRevise = false } = {}) {
  if (forceRevise) {
    return { verdict: 'revise', tier: 'none', multiplier: 0 }
  }
  const score = clampScore(overallScore)
  const row = TIER_TABLE.find((entry) => score >= entry.min) || TIER_TABLE[TIER_TABLE.length - 1]
  return {
    verdict: row.verdict,
    tier: row.tier,
    multiplier: row.multiplier,
  }
}

/**
 * Server-side deterministic reward computation from validated rubric dimensions.
 * Never accepts raw XP or stat numbers from an LLM.
 */
export function computeRewardsFromRubric({
  dimensions,
  baseRewards = {},
  baseAttributes = {},
  difficulty = 'standard',
  forceRevise = false,
  feedback = null,
} = {}) {
  const normalized = normalizeRubricDimensions(dimensions)
  const overallScore = computeOverallScore(normalized)
  const { verdict, tier, multiplier } = tierFromScore(overallScore, { forceRevise })

  if (verdict === 'revise' || multiplier === 0) {
    return {
      verdict: 'revise',
      tier: 'none',
      multiplier: 0,
      overallScore,
      dimensions: normalized,
      feedback: normalizeFeedback(feedback, normalized, 'revise'),
      rewards: {
        xp: 0,
        attributes: {},
        resources: { cp: 0, ap: 0, mp: 0, sp: 0, dp: 0, kp: 0 },
      },
    }
  }

  const baseXp = Math.max(10, Number(baseRewards?.xp) || 20)
  const scaledBaseXp = scaleXp(baseXp, difficulty)
  const xp = Math.max(1, Math.round(scaledBaseXp * multiplier))

  const resourceKeys = ['cp', 'ap', 'mp', 'sp', 'dp', 'kp']
  const resources = {}
  for (const key of resourceKeys) {
    const baseVal = Number(baseRewards?.[key]) || 0
    resources[key] = baseVal > 0 ? Math.max(1, Math.round(baseVal * multiplier)) : 0
  }

  // Ensure meaningful resource deltas when stage rewards only define xp/cp/ap
  if (resources.ap === 0 && resources.mp === 0 && resources.dp === 0) {
    resources.ap = Math.max(1, Math.round(4 * multiplier))
    resources.dp = Math.max(1, Math.round(3 * multiplier))
  }

  const attrSource = Object.keys(baseAttributes || {}).length > 0
    ? baseAttributes
    : { awareness: 1, focus: 1, discipline: 1 }

  const attributes = {}
  for (const [attr, val] of Object.entries(attrSource)) {
    const num = Number(val) || 0
    if (num > 0) {
      attributes[attr] = Math.max(1, Math.round(num * multiplier))
    }
  }

  return {
    verdict,
    tier,
    multiplier,
    overallScore,
    dimensions: normalized,
    feedback: normalizeFeedback(feedback, normalized, tier),
    rewards: {
      xp,
      attributes,
      resources,
    },
  }
}

function normalizeFeedback(feedback, dimensions, tier) {
  const strengths = Array.isArray(feedback?.strengths)
    ? feedback.strengths.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4)
    : []
  const missing = Array.isArray(feedback?.missing)
    ? feedback.missing.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4)
    : []

  if (strengths.length === 0 && tier !== 'revise') {
    if (dimensions.specificity >= 70) strengths.push('Grounded in a concrete situation and action.')
    if (dimensions.alignment >= 70) strengths.push('Directly addresses the stage objective.')
    if (dimensions.honesty >= 70) strengths.push('Candid, non-performative self-observation.')
    if (dimensions.depth >= 70) strengths.push('Explains why the practice worked or what shifted.')
  }

  if (missing.length === 0 && (tier === 'revise' || tier === 'bronze')) {
    if (dimensions.specificity < 60) missing.push('Name the exact time, place, or trigger you encountered.')
    if (dimensions.alignment < 60) missing.push('Tie your action directly back to the stage task.')
    if (dimensions.honesty < 60) missing.push('Note what pulled you off-track or resisted you.')
    if (dimensions.depth < 60) missing.push('Add one sentence on what changed or what you learned.')
  }

  const defaultSummary = tier === 'revise'
    ? 'This submission needs more concrete detail before it can be sealed.'
    : tier === 'mythic'
      ? 'Exceptional clarity, candor, and insight into your practice.'
      : tier === 'gold'
        ? 'Strong, specific reflection with clear behavioral insight.'
        : tier === 'silver'
          ? 'Solid stage completion with clear action and reflection.'
          : 'Accepted at baseline; deeper specifics will raise your tier.'

  return {
    summary: typeof feedback?.summary === 'string' && feedback.summary.trim()
      ? feedback.summary.trim()
      : defaultSummary,
    strengths,
    missing,
  }
}

const BUCKET_SCORE = {
  none: 12,
  low: 48,
  medium: 72,
  high: 94,
}

/**
 * Maps a validated Judge v2 (alg13-judge-v1) output—or an explicit 0-100 rubric payload—
 * into the unified rubric & server-computed reward contract.
 */
export function scoreFromJudgeV2(rawV2, { baseRewards = {}, baseAttributes = {}, difficulty = 'standard' } = {}) {
  const reasonCodes = Array.isArray(rawV2?.reasonCodes) ? rawV2.reasonCodes : []
  const forceRevise = Boolean(
    rawV2?.onTopic === false
      || reasonCodes.includes('OFF_TOPIC')
      || reasonCodes.includes('COPY_PASTE')
      || reasonCodes.includes('NO_GENUINE_CONTENT'),
  )

  const hasNumericDimensions = rawV2?.dimensions
    && typeof rawV2.dimensions.specificity === 'number'
    && typeof rawV2.dimensions.alignment === 'number'
    && typeof rawV2.dimensions.honesty === 'number'
    && typeof rawV2.dimensions.depth === 'number'

  const dimensions = hasNumericDimensions
    ? rawV2.dimensions
    : {
        specificity: BUCKET_SCORE[rawV2?.specificity] ?? 50,
        alignment: rawV2?.onTopic === false ? 10 : (BUCKET_SCORE[rawV2?.relevance] ?? 50),
        honesty: forceRevise ? 25 : Math.round(((BUCKET_SCORE[rawV2?.application] ?? 60) + (BUCKET_SCORE[rawV2?.relevance] ?? 60)) / 2),
        depth: BUCKET_SCORE[rawV2?.depth] ?? 50,
      }

  const missing = []
  if (reasonCodes.includes('COPY_PASTE')) {
    missing.push('Write your own original observation instead of repeating the prompt or prior entries.')
  } else if (reasonCodes.includes('OFF_TOPIC') || rawV2?.onTopic === false) {
    missing.push('Respond directly to this stage task rather than unrelated notes.')
  } else if (reasonCodes.includes('THIN_EFFORT')) {
    missing.push('Expand with a specific moment, what you actually did, and what shifted.')
  }

  return computeRewardsFromRubric({
    dimensions,
    baseRewards,
    baseAttributes,
    difficulty,
    forceRevise,
    feedback: rawV2?.feedback || { missing },
  })
}

/**
 * Deterministic fallback scorer used when Gemini is unavailable or SEMANTIC_REWARDS is off.
 * Returns the exact same JSON contract as semantic scoring.
 */
export function scoreDeterministicFallback({
  fields = {},
  reflection = '',
  gate = null,
  stage = null,
  alg01Evaluation = null,
  baseRewards = {},
  baseAttributes = {},
  difficulty = 'standard',
  forceRevise = false,
} = {}) {
  const combined = [
    reflection,
    ...Object.values(fields || {}).filter((v) => typeof v === 'string'),
  ]
    .join(' ')
    .trim()

  const words = combined.split(/\s+/).filter(Boolean)
  const wordCount = words.length
  const uniqueWords = new Set(words.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean)).size
  const lexicalRichness = wordCount > 0 ? uniqueWords / wordCount : 0

  const hasConcreteMarkers = /\b(\d+|min|minutes|hour|morning|evening|night|desk|phone|room|tab|urge|noticed|stopped|paused|breathed|because|instead)\b/i.test(combined)
  const hasCausalInsight = /\b(because|since|so that|which made|realized|learned|pattern|trigger|shifted)\b/i.test(combined)
  const hasHonestyMarkers = /\b(hard|struggled|distracted|slipped|resist|tempted|almost|imperfect|failed|honestly|urged|pulled)\b/i.test(combined)

  const stageKeywords = [
    ...(gate?.name ? gate.name.toLowerCase().split(/\s+/) : []),
    ...(stage?.title ? stage.title.toLowerCase().split(/\s+/) : []),
    ...(stage?.objective ? stage.objective.toLowerCase().split(/\s+/) : []),
  ].filter((w) => w.length >= 4)

  const lower = combined.toLowerCase()
  const keywordHits = stageKeywords.filter((kw) => lower.includes(kw)).length

  const algScore = Number(alg01Evaluation?.qualityScore)
  const algBonus = Number.isFinite(algScore) ? Math.round(algScore * 20) : 0

  if (wordCount < 6) {
    return computeRewardsFromRubric({
      dimensions: { specificity: 18, alignment: 22, honesty: 30, depth: 15 },
      baseRewards,
      baseAttributes,
      difficulty,
      forceRevise: true,
      feedback: {
        summary: 'Too brief to evaluate. Share what happened, what you did, and what you noticed.',
        missing: [
          'Describe the concrete situation where you practiced.',
          'Explain the specific action you took and why.',
        ],
      },
    })
  }

  const specificity = clampScore(
    32
      + Math.min(35, wordCount * 0.9)
      + (hasConcreteMarkers ? 18 : 0)
      + Math.min(15, algBonus * 0.5),
  )
  const alignment = clampScore(
    45
      + Math.min(25, keywordHits * 6)
      + (Object.keys(fields || {}).length >= 2 ? 15 : 5)
      + Math.min(15, algBonus * 0.5),
  )
  const honesty = clampScore(
    44
      + (hasHonestyMarkers ? 26 : 10)
      + Math.round(lexicalRichness * 22),
  )
  const depth = clampScore(
    28
      + Math.min(34, wordCount * 0.75)
      + (hasCausalInsight ? 24 : 0)
      + (wordCount >= 35 ? 10 : 0),
  )

  let dimensions = { specificity, alignment, honesty, depth }
  if (forceRevise) {
    const rawOverall = computeOverallScore(dimensions)
    if (rawOverall > 40) {
      const scale = 40 / rawOverall
      dimensions = {
        specificity: clampScore(specificity * scale),
        alignment: clampScore(alignment * scale),
        honesty: clampScore(honesty * scale),
        depth: clampScore(depth * scale),
      }
    }
  }

  return computeRewardsFromRubric({
    dimensions,
    baseRewards,
    baseAttributes,
    difficulty,
    forceRevise,
  })
}
