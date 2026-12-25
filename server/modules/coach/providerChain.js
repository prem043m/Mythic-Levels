/**
 * Coach Provider Chain and Fallback Orchestrator (WP-B5)
 *
 * Sequence:
 * 1. Distress / Injection safety check.
 * 2. Consent check (stored user_settings.coach_ai_consent).
 * 3. Daily usage cap check (usage_counters).
 * 4. Gemini provider invocation (with 8s timeout).
 * 5. Output validation.
 * 6. Fallback to rule-based provider with authored notice and status code.
 *
 * Privacy Invariants:
 * - NO question or answer text stored in database or logs.
 * - Log only codes, latency, token counts, request ID.
 */
import { search } from '../../coach/retriever.js'
import { ruleBasedProvider } from '../../coach/provider.js'
import { buildCoachContext } from './context.js'
import { COACH_MAX_ANSWER_CHARS, evaluateQuestionSafety, validateCoachOutput } from './safety.js'
import { getUsageCount, incrementUsageCount } from '../../platform/usageCounters.js'
import { asClock } from '../../platform/clock.js'

export const DEFAULT_COACH_DAILY_CAP = 20
export const COACH_TIMEOUT_MS = 8000

export const COACH_STATUS_NOTICES = Object.freeze({
  COACH_CONSENT_OFF: 'Coach AI is turned off in Settings. Answered with standard Gate guidance.',
  COACH_NOT_CONFIGURED: 'Coach AI is not configured on this server. Answered with standard Gate guidance.',
  COACH_RATE_LIMITED: "You have reached today's Coach AI question limit. Answered with standard Gate guidance.",
  COACH_TIMEOUT: 'Coach AI took too long to respond. Answered with standard Gate guidance.',
  COACH_PROVIDER_ERROR: 'Coach AI encountered an issue. Answered with standard Gate guidance.',
})

export async function executeCoachQuery({
  db,
  userId,
  question,
  gateId = null,
  stageId = null,
  env = process.env,
  clock = () => new Date(),
  coachProvider = null,
  dailyCap = DEFAULT_COACH_DAILY_CAP,
} = {}) {
  const started = Date.now()
  const clk = asClock(clock)
  const trimmedQ = String(question || '').trim()

  // 1. Safety Filter (Distress and Injection)
  const safety = evaluateQuestionSafety(trimmedQ)
  if (!safety.safe) {
    return {
      status: safety.statusCode,
      answer: safety.reply,
      mode: 'safety',
      provider: 'safety-guard',
      notice: null,
      sources: [],
      latencyMs: Date.now() - started,
    }
  }

  // 2. Build Server-Side Context (Zero player text / PII)
  const context = buildCoachContext(db, { userId, gateId, stageId })

  // Helper for rule-based fallback
  const getRuleBasedFallback = async (statusCode) => {
    const passages = search(trimmedQ, { gateId, k: 3 })
    const ruleAnswer = await ruleBasedProvider.answer({ question: trimmedQ, passages, context })
    return {
      status: statusCode,
      answer: ruleAnswer.answer,
      mode: 'rule-based',
      provider: 'rule-based',
      notice: COACH_STATUS_NOTICES[statusCode] || 'Answered with standard Gate guidance.',
      sources: ruleAnswer.sources || [],
      context,
      latencyMs: Date.now() - started,
    }
  }

  // 3. Stored Consent Check (Must be explicitly true in database)
  let consent = false
  if (db && userId) {
    try {
      const row = db.prepare('select coach_ai_consent from user_settings where user_id=?').get(userId)
      consent = Boolean(row?.coach_ai_consent)
    } catch {
      consent = false
    }
  }
  if (!consent) {
    return getRuleBasedFallback('COACH_CONSENT_OFF')
  }

  // 4. API Key Configuration Check
  const apiKey = env.GEMINI_API_KEY
  const hasKey = Boolean(typeof apiKey === 'string' && apiKey.trim())
  if (!hasKey && !coachProvider) {
    return getRuleBasedFallback('COACH_NOT_CONFIGURED')
  }

  // 5. Daily Cap Check (via usage_counters)
  const dateKey = clk.iso().slice(0, 10)
  const usedToday = db && userId ? getUsageCount(db, userId, 'coach', dateKey) : 0
  if (usedToday >= dailyCap) {
    return getRuleBasedFallback('COACH_RATE_LIMITED')
  }

  // 6. Record Usage Counter: count every call that reaches the provider toward the daily cap
  if (db && userId) {
    incrementUsageCount(db, userId, 'coach', dateKey, clk.iso())
  }

  // 7. Invoke Provider (Injected stub or live Gemini provider)
  try {
    let rawAnswer = null
    const passages = search(trimmedQ, { gateId, k: 3 })
    const sources = passages.map((p) => ({ id: p.id, gateId: p.gateId, label: p.label }))

    if (coachProvider) {
      rawAnswer = await coachProvider.answer({ question: trimmedQ, passages, context })
    } else {
      // Live Gemini Assistant Invocation with BM25 grounded passages
      const model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
      const systemInstruction = [
        'You are the Arcana Coach, a supportive practice guide.',
        'Answer only from the provided Gate and stage passages.',
        'Never invent practices, terms, or lore.',
        'If the passages do not cover the question, say so plainly (that it is not in the Guide) and name the closest Gate.',
        'Never shame the player. You cannot award XP, increase levels, or alter game state.',
        `Be brief: respond in plain text only (no markdown) and keep the answer under ${COACH_MAX_ANSWER_CHARS} characters.`,
      ].join(' ')

      const passagesText = passages.length > 0
        ? passages.map((p) => `[${p.id}] (${p.label})\n${p.text}${p.task ? `\nPractice: ${p.task}` : ''}`).join('\n\n')
        : 'NONE (no matching passages found in the Guide)'

      const prompt = `Context:
- Closest/Active Gate: ${context.gateTitle}
- Stage Task: ${context.stagePrompt}
- Player Level: ${context.level}
- Streak: ${context.streak}
- Recent Disciplines: ${context.recentReasonCodes.join(', ')}

Retrieved Gate and Stage Passages (top ${passages.length}):
${passagesText}

Player Question: ${trimmedQ}`

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), COACH_TIMEOUT_MS)

      try {
        const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`
        const upstream = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 600 },
          }),
        })
        clearTimeout(timer)
        if (!upstream.ok) {
          return getRuleBasedFallback('COACH_PROVIDER_ERROR')
        }
        const data = await upstream.json()
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text
        rawAnswer = { answer: text, sources }
      } catch (err) {
        clearTimeout(timer)
        if (err.name === 'AbortError') {
          return getRuleBasedFallback('COACH_TIMEOUT')
        }
        return getRuleBasedFallback('COACH_PROVIDER_ERROR')
      }
    }

    // 8. Validate Output (strip markdown, enforce real length cap, reject ungrounded app terms)
    const validation = validateCoachOutput(rawAnswer?.answer || '', COACH_MAX_ANSWER_CHARS, { passages, context })
    if (!validation.valid) {
      return getRuleBasedFallback('COACH_PROVIDER_ERROR')
    }

    // 9. Completed provider invocation
    return {
      status: 'COACH_OK',
      answer: validation.value,
      mode: 'gemini',
      provider: coachProvider?.name || 'gemini-3.5-flash-lite',
      notice: null,
      sources: rawAnswer.sources || sources,
      context,
      latencyMs: Date.now() - started,
    }
  } catch {
    return getRuleBasedFallback('COACH_PROVIDER_ERROR')
  }
}
