import fs from 'node:fs'
import path from 'node:path'
import { listGates } from '@/data/catalog'

/**
 * Coach Safety and Validation Module (WP-B5)
 * Enforces:
 * 1. Fixed authored region-neutral reply for distress topics (encourage trusted support, emergency services, no clinical/crisis advice).
 * 2. Neutral refusal for prompt injection or attempts to tamper with XP, level, or streaks.
 * 3. Output validation: strip markdown to plain text, length cap (1500 chars), no external links, no claims of awarding progression, and reject ungrounded app-specific terms not in retrieved passages.
 * 4. Zero shame wording.
 */

export const COACH_MAX_ANSWER_CHARS = 1500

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

export function stripMarkdown(text) {
  if (typeof text !== 'string') return ''
  return text
    .replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const CATALOG_ARCHETYPE_TERMS = [
  'gremlin',
  'troll',
  'goblin',
  'orc',
  'fairy',
  'dwarf',
  'kitsune',
  'asura',
  'minotaur',
]

const INVENTED_APP_TERM_PATTERNS = [
  /\b(?:beast|human|sage)-\d+(?:-day-\d+|-boss)?\b/gi,
  /\bThe\s+[A-Z][a-z]+\s+of\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/g,
  /\b(?:Gate|Trial|Ritual|Realm|Order|Crest|Sigil|Seal|Crown)\s+of\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/g,
  /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+(?:Protocol|Ritual|Sigil|Crest)\b/g,
  /\b(?:wyvern|chimera|griffin|basilisk|kraken|hydra|phoenix|golem|specter|wraith|leviathan|cerberus)\b/gi,
  /\bBoss\s+Trial\b/g,
]

function findUngroundedAppTerm(plainText, passages = [], context = null) {
  const parts = (passages || []).flatMap((p) => [p.id, p.gateId, p.label, p.text, p.task].filter(Boolean))
  if (context?.gateTitle && context.gateTitle !== 'General Path Guidance') {
    parts.push(context.gateTitle)
  }
  const allowedLower = parts.join(' ').toLowerCase()
  const plainLower = plainText.toLowerCase()

  // 1. Catalog Gate IDs and full names must appear in retrieved passages (or closest Gate title)
  for (const gate of listGates()) {
    const idRe = new RegExp(`\\b${gate.id.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'i')
    if (idRe.test(plainLower) && !allowedLower.includes(gate.id.toLowerCase())) {
      return gate.id
    }
    if (plainLower.includes(gate.name.toLowerCase()) && !allowedLower.includes(gate.name.toLowerCase())) {
      return gate.name
    }
  }

  // 2. Catalog creature/archetype terms must appear in retrieved passages
  for (const term of CATALOG_ARCHETYPE_TERMS) {
    const termRe = new RegExp(`\\b${term}s?\\b`, 'i')
    if (termRe.test(plainLower) && !allowedLower.includes(term)) {
      return term
    }
  }

  // 3. Invented or ungrounded Gate/lore/practice terms not in retrieved passages
  for (const pattern of INVENTED_APP_TERM_PATTERNS) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(plainText)) !== null) {
      const candidate = match[0]
      if (!allowedLower.includes(candidate.toLowerCase())) {
        return candidate
      }
    }
  }

  return null
}

export function validateCoachOutput(text, maxChars = COACH_MAX_ANSWER_CHARS, { passages = [], context = null } = {}) {
  if (typeof text !== 'string') return { valid: false, reason: 'NOT_STRING' }

  // Must not contain external URLs (checked before markdown link stripping)
  if (/https?:\/\/|www\./i.test(text)) {
    return { valid: false, reason: 'CONTAINS_EXTERNAL_URL' }
  }

  const plain = stripMarkdown(text)
  if (plain.length === 0) return { valid: false, reason: 'EMPTY' }
  if (plain.length > maxChars) return { valid: false, reason: 'EXCEEDS_LENGTH_CAP' }

  // Must not claim to award XP, modify levels or streaks
  if (/\b(i\s+have\s+awarded\s+you|awarded\s+\d+\s*xp|your\s+level\s+is\s+now|streak\s+increased\s+to)\b/i.test(plain)) {
    return { valid: false, reason: 'CLAIMS_PROGRESSION_AWARD' }
  }

  // Must not claim app-specific terms not present in retrieved passages
  const ungroundedTerm = findUngroundedAppTerm(plain, passages, context)
  if (ungroundedTerm) {
    return { valid: false, reason: 'UNGROUNDED_APP_TERM', term: ungroundedTerm }
  }

  return { valid: true, value: plain }
}
