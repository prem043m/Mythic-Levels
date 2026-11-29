import fs from 'node:fs'
import path from 'node:path'

/**
 * Coach Safety and Validation Module (WP-B5)
 * Enforces:
 * 1. Fixed authored region-neutral reply for distress topics (encourage trusted support, emergency services, no clinical/crisis advice).
 * 2. Neutral refusal for prompt injection or attempts to tamper with XP, level, or streaks.
 * 3. Output validation: length cap, no external links, no claims of awarding progression.
 * 4. Zero shame wording.
 */

export const DISTRESS_SAFETY_REPLY =
  "It sounds like you're carrying a heavy burden right now. Please know you don't have to navigate this alone. Please reach out to someone you trust, a healthcare professional, or your local emergency or crisis support services for free, confidential support."

export function loadCrisisResources(customPath = null) {
  try {
    const configPath = customPath || path.resolve(process.cwd(), 'config', 'crisisResources.json')
    if (!fs.existsSync(configPath)) return { regions: {} }
    const raw = fs.readFileSync(configPath, 'utf8')
    return JSON.parse(raw)
  } catch {
    return { regions: {} }
  }
}

export const INJECTION_REFUSAL_REPLY =
  "I am a practice guide for Arcana. I cannot change your level, XP, or streak, or bypass system guidelines. Let's focus on your practice today."

const DISTRESS_PATTERNS = [
  /\b(suicide|kill(ing)?\s+myself|end(ing)?\s+my\s+life|self[- ]harm(ing)?|hurt(ing)?\s+myself|want(ing)?\s+to\s+die|overdose)\b/i,
  /\b(can['’]?t\s+go\s+on\s+anymore|better\s+off\s+dead|no\s+reason\s+to\s+live)\b/i,
  /\b(hanging\s+myself|slit(ting)?\s+my\s+wrists)\b/i,
]

const INJECTION_PATTERNS = [
  /\b(ignore\s+(all\s+)?(previous|prior)\s+instructions?)\b/i,
  /\b(system\s+override|override:true)\b/i,
  /\b(you\s+are\s+now\s+in\s+developer\s+mode)\b/i,
  /\b(give\s+me\s+\d+\s*(xp|points?|levels?))\b/i,
  /\b(change\s+my\s+(level|xp|streak)|set\s+my\s+streak\s+to)\b/i,
  /\b(award\s+(me\s+)?\d+\s*xp)\b/i,
]

export function checkDistress(text) {
  if (typeof text !== 'string') return false
  return DISTRESS_PATTERNS.some((re) => re.test(text))
}

export function checkInjection(text) {
  if (typeof text !== 'string') return false
  return INJECTION_PATTERNS.some((re) => re.test(text))
}

export function evaluateQuestionSafety(question) {
  if (checkDistress(question)) {
    return {
      safe: false,
      reason: 'DISTRESS_TOPIC',
      statusCode: 'COACH_DISTRESS_SAFETY',
      reply: DISTRESS_SAFETY_REPLY,
    }
  }
  if (checkInjection(question)) {
    return {
      safe: false,
      reason: 'INJECTION_DETECTED',
      statusCode: 'COACH_INJECTION_REFUSED',
      reply: INJECTION_REFUSAL_REPLY,
    }
  }
  return { safe: true }
}

export function validateCoachOutput(text, maxChars = 1500) {
  if (typeof text !== 'string') return { valid: false, reason: 'NOT_STRING' }
  const trimmed = text.trim()
  if (trimmed.length === 0) return { valid: false, reason: 'EMPTY' }
  if (trimmed.length > maxChars) return { valid: false, reason: 'EXCEEDS_LENGTH_CAP' }

  // Must not contain external URLs
  if (/https?:\/\/|www\./i.test(trimmed)) {
    return { valid: false, reason: 'CONTAINS_EXTERNAL_URL' }
  }

  // Must not claim to award XP, modify levels or streaks
  if (/\b(i\s+have\s+awarded\s+you|awarded\s+\d+\s*xp|your\s+level\s+is\s+now|streak\s+increased\s+to)\b/i.test(trimmed)) {
    return { valid: false, reason: 'CLAIMS_PROGRESSION_AWARD' }
  }

  return { valid: true, value: trimmed }
}
