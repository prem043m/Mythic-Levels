import { GoogleGenAI } from '@google/genai'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { asClock } from '../../platform/clock.js'
import {
  completeQuest,
  createInitialState,
  levelFromXp,
  normalizeLoadedState,
} from '@/services/progression/engine'
import { getGateById, getQuest } from '@/data/catalog'
import { generateDailyPlan } from '@/services/quests/dailyPlan'
import {
  detectDeterministicCopyPaste,
  evaluateJudgeV2Result,
} from '../../progression/semanticJudgeV2.js'
import { createGeminiJudgeV2 } from '../../geminiSemanticJudgeV2.js'
import { scoreDeterministicFallback, scoreFromJudgeV2 } from './scoring.js'
import { transitionDailyQuest } from './domain/dailyQuestMachine.js'
import { transitionStageAttempt } from './domain/stageAttemptMachine.js'
import { notifyAdminEvent } from '../adminNotify/service.js'

/**
 * State Ownership Boundary (Vertical Slice V1):
 * - Server-owned fields: `progress` (gates, days, questsCompleted, practiceMinutes,
 *   longestFocusMinutes, knowledgeQuests, listeningPractices, observationQuests, streak,
 *   missedThenReturned, events, history) and `player` progression stats (xp, mp, sp, ap,
 *   dp, kp, cp, attributes, attributeHistory, currentArcana, currentGate, titles, achievements).
 * - Client-owned fields: `settings`, client `drafts`, `progress.dailyPlans`,
 *   `progress.reflections`, and profile display (`player.name`, `player.avatar`).
 */
export const SERVER_OWNED_PLAYER_FIELDS = Object.freeze([
  'xp',
  'mp',
  'sp',
  'ap',
  'dp',
  'kp',
  'cp',
  'attributes',
  'attributeHistory',
  'currentArcana',
  'currentGate',
  'titles',
  'achievements',
])

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata'

function canonicalTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 100) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

export function dateKeyInTimeZone(dateInput, timeZone = DEFAULT_TIME_ZONE) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput)
  const tz = canonicalTimeZone(timeZone) || DEFAULT_TIME_ZONE
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

export function getPlayerTimeZone(db, userId, state = null) {
  try {
    const row = db.prepare('select time_zone from user_settings where user_id=?').get(userId)
    const fromDb = canonicalTimeZone(row?.time_zone)
    if (fromDb) return fromDb
  } catch {
    // ignore
  }
  return canonicalTimeZone(state?.settings?.timeZone) || DEFAULT_TIME_ZONE
}

export function isServerProgressionEnabled(env = process.env) {
  return env?.SERVER_PROGRESSION === '1'
}

export function isSemanticRewardsEnabled(env = process.env) {
  return env?.SEMANTIC_REWARDS === '1'
}

export function areSemanticDecisionsApproved(approvalsPath = null) {
  try {
    const filePath = approvalsPath || path.resolve(process.cwd(), 'config', 'approvals.json')
    if (!fs.existsSync(filePath)) return false
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return Boolean(parsed['D-14'] && parsed['D-17'] && parsed['D-18'] && parsed['D-19'])
  } catch {
    return false
  }
}

export function isRitualMinimumApproved(approvalsPath = null) {
  try {
    const filePath = approvalsPath || path.resolve(process.cwd(), 'config', 'approvals.json')
    if (!fs.existsSync(filePath)) return false
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return Boolean(parsed['D-16'])
  } catch {
    return false
  }
}

export const SIDE_QUEST_REWARD_PROPOSAL = Object.freeze({
  approved: false,
  afternoonBaseXp: 12,
  eveningBaseXp: 8,
  dailyCapXp: 20,
})

export const QUEST_COPY = Object.freeze({
  tooShort: 'Take a little more time with this practice. You can complete it once the minimum sitting time is reached.',
  lapsed: 'Yesterday’s practice closed without penalty. Nothing you earned was lost — restart gently whenever you are ready.',
  reEntry: 'A gentle restart is ready. Accept when you want to begin today’s step.',
  overdue: 'The planned window has passed. Take the time you need — there is no penalty.',
  rewardPendingApproval: 'Completes with no XP reward yet (side-quest rewards await owner approval).',
})

export function getSemanticGatesStatus({ db = null, userId = null, env = process.env, approvalOverride = null } = {}) {
  const approvalsOk = approvalOverride === false
    ? false
    : (approvalOverride === true || areSemanticDecisionsApproved())
  const flagOk = isSemanticRewardsEnabled(env)
  const keyOk = Boolean(typeof env?.GEMINI_API_KEY === 'string' && env.GEMINI_API_KEY.trim())

  let consentOk = false
  if (db && userId) {
    try {
      const row = db.prepare('select semantic_consent from user_settings where user_id=?').get(userId)
      consentOk = Boolean(row?.semantic_consent)
    } catch {
      consentOk = false
    }
  }

  return [
    { id: 'approvals', label: 'Policy approvals (D-14, D-17, D-18, D-19)', ok: approvalsOk, reasonCode: approvalsOk ? 'OK' : 'SEMANTIC_APPROVAL_PENDING' },
    { id: 'semanticRewards', label: 'SEMANTIC_REWARDS flag', ok: flagOk, reasonCode: flagOk ? 'OK' : 'SEMANTIC_OFF' },
    { id: 'keyConfigured', label: 'Gemini API key configured', ok: keyOk, reasonCode: keyOk ? 'OK' : 'SEMANTIC_NOT_CONFIGURED' },
    { id: 'consent', label: 'User semanticConsent', ok: consentOk, reasonCode: consentOk ? 'OK' : 'SEMANTIC_CONSENT_OFF' },
    { id: 'judgeV2Wired', label: 'Judge v2 (alg13-judge-v1) wired', ok: true, reasonCode: 'OK' },
  ]
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}

function hashRequestPayload(payload) {
  return crypto.createHash('sha256').update(canonicalJson(payload)).digest('hex')
}

export function validIdempotencyKey(key) {
  return typeof key === 'string' && key.trim().length >= 1 && key.trim().length <= 128
}

/**
 * Ensures a user has a row in `progression_state`.
 * If absent and a legacy save exists in `saves`, imports it once as `LEGACY_IMPORT`
 * into `reward_ledger` with no replay.
 */
export function ensureProgressionState(db, userId, clock) {
  const clk = asClock(clock)
  const existing = db.prepare('select state_json, revision, legacy_imported_at from progression_state where user_id=?').get(userId)
  if (existing) {
    return {
      state: normalizeLoadedState(JSON.parse(existing.state_json)),
      revision: existing.revision,
      legacyImportedAt: existing.legacy_imported_at,
      importedNow: false,
    }
  }

  const nowIso = clk.iso()
  const saveRow = db.prepare('select state from saves where user_id=?').get(userId)
  let state
  let legacyImportedAt = null

  if (saveRow?.state) {
    state = normalizeLoadedState(JSON.parse(saveRow.state))
    legacyImportedAt = nowIso
  } else {
    state = createInitialState({ name: 'Seeker' })
  }

  db.prepare(`
    insert into progression_state(user_id, state_json, revision, legacy_imported_at, updated_at)
    values(?, ?, 1, ?, ?)
    on conflict(user_id) do nothing
  `).run(userId, JSON.stringify(state), legacyImportedAt, nowIso)

  if (legacyImportedAt) {
    const existingImport = db.prepare("select id from reward_ledger where user_id=? and entry_type='LEGACY_IMPORT'").get(userId)
    if (!existingImport) {
      const p = state.player || {}
      db.prepare(`
        insert into reward_ledger(
          id, user_id, submission_id, entry_type, gate_id, quest_id,
          xp, cp, ap, mp, sp, dp, kp, metadata_json, created_at
        ) values(?, ?, null, 'LEGACY_IMPORT', null, null, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        Number(p.xp) || 0,
        Number(p.cp) || 0,
        Number(p.ap) || 0,
        Number(p.mp) || 0,
        Number(p.sp) || 0,
        Number(p.dp) || 0,
        Number(p.kp) || 0,
        JSON.stringify({ source: 'saves', importedAt: nowIso }),
        nowIso,
      )
    }
  }

  const row = db.prepare('select state_json, revision, legacy_imported_at from progression_state where user_id=?').get(userId)
  return {
    state: normalizeLoadedState(JSON.parse(row.state_json)),
    revision: row.revision,
    legacyImportedAt: row.legacy_imported_at,
    importedNow: Boolean(legacyImportedAt),
  }
}

export function getProgressionToday({ db, userId, clock, env = process.env }) {
  const clk = asClock(clock)
  const hasSave = Boolean(
    db.prepare('select 1 from saves where user_id=?').get(userId)
    || db.prepare('select 1 from progression_state where user_id=?').get(userId),
  )
  const ensured = ensureProgressionState(db, userId, clk)
  const timeZone = getPlayerTimeZone(db, userId, ensured.state)
  const dateKey = dateKeyInTimeZone(clk.now(), timeZone)
  const reconciled = reconcileDailyQuests(db, userId, ensured.state, clk, { timeZone })
  const state = reconciled.state
  const revision = reconciled.revision ?? ensured.revision
  const legacyImportedAt = ensured.legacyImportedAt
  const arcana = state.player?.currentArcana || 'beast'
  const gateNum = state.player?.currentGate || 1
  const gates = state.progress?.gates || {}
  const activeGateId = Object.keys(gates).find((id) => gates[id]?.unlocked && !gates[id]?.completedAt) || 'beast-01'
  const gate = getGateById(activeGateId)
  const gateRecord = gates[activeGateId] || { days: {} }
  const completedTodayCount = gate
    ? gate.days.filter((d) => gateRecord.days?.[d.day]?.completedDate === dateKey).length
    : 0
  const nextStage = gate
    ? gate.days.find((d) => !gateRecord.days?.[d.day]?.completedAt) || null
    : null

  let ledgerHistory = []
  try {
    const ledgerRows = db.prepare(`
      select id, entry_type, gate_id, quest_id, xp, cp, ap, mp, sp, dp, kp, metadata_json, created_at
      from reward_ledger
      where user_id=?
      order by created_at desc
      limit 12
    `).all(userId)
    ledgerHistory = ledgerRows.map((row) => {
      let meta = {}
      try {
        meta = row.metadata_json ? JSON.parse(row.metadata_json) : {}
      } catch {
        meta = {}
      }
      return {
        id: row.id,
        entryType: row.entry_type,
        gateId: row.gate_id,
        questId: row.quest_id,
        xp: Number(row.xp) || 0,
        cp: Number(row.cp) || 0,
        ap: Number(row.ap) || 0,
        mp: Number(row.mp) || 0,
        sp: Number(row.sp) || 0,
        dp: Number(row.dp) || 0,
        kp: Number(row.kp) || 0,
        tier: meta.tier || null,
        overallScore: typeof meta.overallScore === 'number' ? meta.overallScore : null,
        checkedBy: meta.checkedBy || (meta.semanticStatus === 'SEMANTIC_SCORED' ? 'semantic' : 'keywords'),
        createdAt: row.created_at,
      }
    })
  } catch {
    ledgerHistory = []
  }

  return {
    dateKey,
    timeZone,
    revision,
    hasSave,
    legacyImportedAt,
    serverProgression: isServerProgressionEnabled(env),
    semanticRewards: isSemanticRewardsEnabled(env),
    semanticGates: getSemanticGatesStatus({ db, userId, env }),
    ledgerHistory,
    player: {
      level: levelFromXp(state.player?.xp || 0),
      xp: state.player?.xp || 0,
      cp: state.player?.cp || 0,
      ap: state.player?.ap || 0,
      mp: state.player?.mp || 0,
      sp: state.player?.sp || 0,
      dp: state.player?.dp || 0,
      kp: state.player?.kp || 0,
      currentArcana: arcana,
      currentGate: gateNum,
    },
    activeGateId,
    completedTodayCount,
    dailyStageLimit: 1,
    nextStage: nextStage ? { id: nextStage.id, day: nextStage.day, title: nextStage.title } : null,
    dailyQuests: state.progress?.dailyQuests?.[dateKey] || {},
    lapsedQuests: collectLapsedQuests(state, dateKey),
    sideQuestRewardProposal: SIDE_QUEST_REWARD_PROPOSAL,
    ritualMinimumApproved: isRitualMinimumApproved(),
    ...(isServerProgressionEnabled(env)
      ? { state: { player: state.player, progress: state.progress } }
      : {}),
  }
}

export async function getProgressionHealth({
  db,
  userId,
  env = process.env,
  getSemanticProvider = null,
  approvalOverride = false,
  ping = false,
} = {}) {
  const gates = getSemanticGatesStatus({ db, userId, env, approvalOverride })
  const gateMap = Object.fromEntries(gates.map((g) => [g.id, g.ok]))
  const approvalsOk = Boolean(gateMap.approvals)
  const flagOk = Boolean(gateMap.semanticRewards)
  const keyOk = Boolean(gateMap.keyConfigured)
  const consentOk = Boolean(gateMap.consent)

  const evaluator = approvalsOk && flagOk && keyOk && consentOk
    ? { status: 'live', mode: 'gemini', label: 'Gemini Live' }
    : !consentOk
      ? { status: 'off', mode: 'structured', label: 'Off' }
      : { status: 'fallback', mode: 'structured', label: 'Structured Check' }

  let hasPersonalization = false
  if (db && userId) {
    try {
      const row = db.prepare('select state_json from progression_state where user_id=?').get(userId)
      const saveRow = !row ? db.prepare('select state from saves where user_id=?').get(userId) : null
      const parsed = row?.state_json ? JSON.parse(row.state_json) : saveRow?.state ? JSON.parse(saveRow.state) : null
      hasPersonalization = Boolean(
        parsed?.profile?.shadow
        || parsed?.profile?.primaryGoal
        || parsed?.player?.primaryGoal
        || (Array.isArray(parsed?.profile?.focusAreas) && parsed.profile.focusAreas.length > 0),
      )
    } catch {
      hasPersonalization = false
    }
  }

  const questGenerator = hasPersonalization
    ? { status: 'live', label: 'Personalized' }
    : { status: 'local', label: 'Local Template' }

  let pingResult = null
  if (ping) {
    const rawProvider = typeof getSemanticProvider === 'function' ? getSemanticProvider() : null
    const apiKey = typeof env?.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : ''
    const model = typeof env?.GEMINI_MODEL === 'string' && env.GEMINI_MODEL.trim() ? env.GEMINI_MODEL.trim() : 'gemini-3.5-flash-lite'
    const startedAt = Date.now()
    if (rawProvider && typeof rawProvider.ping === 'function') {
      try {
        await rawProvider.ping()
        pingResult = { ok: true, latencyMs: Math.max(1, Date.now() - startedAt), errorCode: null }
      } catch {
        pingResult = { ok: false, latencyMs: Math.max(1, Date.now() - startedAt), errorCode: 'PROVIDER_UNAVAILABLE' }
      }
    } else if (!apiKey) {
      pingResult = { ok: false, latencyMs: 0, errorCode: 'NOT_CONFIGURED' }
    } else {
      try {
        const client = new GoogleGenAI({ apiKey, httpOptions: { timeout: 10000, retryOptions: { attempts: 1 } } })
        await client.models.generateContent({
          model,
          contents: 'ok',
          config: { maxOutputTokens: 1, temperature: 0 },
        })
        pingResult = { ok: true, latencyMs: Math.max(1, Date.now() - startedAt), errorCode: null }
      } catch (err) {
        const status = err?.status || err?.code
        const errorCode = status === 429
          ? 'RATE_LIMITED'
          : status === 401 || status === 403
            ? 'INVALID_KEY'
            : status === 404
              ? 'MODEL_NOT_FOUND'
              : 'PROVIDER_UNAVAILABLE'
        pingResult = { ok: false, latencyMs: Math.max(1, Date.now() - startedAt), errorCode }
      }
    }
  }

  return {
    aiStatus: {
      evaluator,
      questGenerator,
    },
    ...(pingResult ? { ping: pingResult } : {}),
  }
}

export async function submitStageServer({
  db,
  userId,
  idempotencyKey,
  body,
  clock,
  env = process.env,
  delivery = null,
  getSemanticProvider = null,
  approvalOverride = false,
}) {
  const clk = asClock(clock)
  if (!validIdempotencyKey(idempotencyKey)) {
    return { status: 400, body: { error: 'invalid-idempotency-key' } }
  }
  const key = idempotencyKey.trim()

  const gateId = typeof body?.gateId === 'string' ? body.gateId : ''
  const questId = typeof body?.questId === 'string' ? body.questId : ''
  const reflection = typeof body?.reflection === 'string' ? body.reflection : ''
  const submission = body?.submission && typeof body.submission === 'object' ? body.submission : null
  const durationMinutes = body?.durationMinutes

  if (!gateId || !questId) {
    return { status: 400, body: { error: 'invalid-request', message: 'gateId and questId are required.' } }
  }

  const requestHash = hashRequestPayload({ gateId, questId, reflection, submission, durationMinutes })

  // 1. Check idempotency before running evaluation
  const existingReq = db.prepare(`
    select request_hash, response_status, response_json
    from progression_idempotency where user_id=? and idempotency_key=?
  `).get(userId, key)
  if (existingReq) {
    if (existingReq.request_hash !== requestHash) {
      return { status: 409, body: { error: 'idempotency-conflict' } }
    }
    return {
      status: existingReq.response_status,
      body: { ...JSON.parse(existingReq.response_json), idempotentReplay: true },
    }
  }

  // 2. Stage-attempt state machine: draft -> submitted -> evaluating
  let sm = transitionStageAttempt('draft', 'SUBMIT')
  sm = transitionStageAttempt(sm.state, 'START_EVALUATION')
  const evaluatingState = sm.state

  const ensured = ensureProgressionState(db, userId, clk)
  const currentState = ensured.state
  const timeZone = getPlayerTimeZone(db, userId, currentState)
  const dateKey = dateKeyInTimeZone(clk.now(), timeZone)

  // Apply user's stored difficulty if present
  const found = getQuest(gateId, questId)
  const alg01Result = completeQuest(currentState, {
    gateId,
    questId,
    reflection,
    submission,
    durationMinutes,
    dateKey,
  })

  // Handle non-accepted / domain errors from ALG-01
  if (!alg01Result.ok) {
    const isRevision = alg01Result.decision === 'NEEDS_REVISION'
    const isReview = alg01Result.decision === 'REVIEW_REQUIRED'
    let attemptState = evaluatingState
    if (isRevision) attemptState = transitionStageAttempt(evaluatingState, 'EVALUATION_NEEDS_REVISION').state
    else if (isReview) attemptState = transitionStageAttempt(evaluatingState, 'EVALUATION_REVIEW_REQUIRED').state

    const fields = submission || (reflection ? { reflection } : {})
    const rubric = scoreDeterministicFallback({
      fields,
      reflection,
      gate: found?.gate || getGateById(gateId),
      stage: found?.quest || null,
      alg01Evaluation: alg01Result.evaluation,
      baseRewards: found?.quest?.rewards,
      baseAttributes: found?.quest?.attributes,
      difficulty: currentState.settings?.difficulty || 'standard',
      forceRevise: true,
    })

    const errStatus = alg01Result.error === 'not-accepted' ? 422 : 400
    const errPayload = {
      ok: false,
      error: alg01Result.error,
      decision: alg01Result.decision || 'REJECTED',
      attemptState,
      evaluation: alg01Result.evaluation || null,
      rubric,
      rewards: { xp: 0, cp: 0, ap: 0 },
      checkedBy: 'keywords',
      semanticStatus: 'SEMANTIC_SKIPPED',
    }

    const nowIso = clk.iso()
    db.exec('begin immediate')
    try {
      const race = db.prepare('select request_hash, response_status, response_json from progression_idempotency where user_id=? and idempotency_key=?').get(userId, key)
      if (race) {
        db.exec('commit')
        if (race.request_hash !== requestHash) return { status: 409, body: { error: 'idempotency-conflict' } }
        return { status: race.response_status, body: { ...JSON.parse(race.response_json), idempotentReplay: true } }
      }
      db.prepare(`
        insert into stage_evaluations(
          id, user_id, gate_id, quest_id, attempt_state, decision,
          alg01_score, alg01_confidence, alg13_category, alg13_quality_mul,
          semantic_status, reason_codes_json, created_at
        ) values(?, ?, ?, ?, ?, ?, ?, ?, null, null, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        gateId,
        questId,
        attemptState,
        alg01Result.decision || alg01Result.error,
        alg01Result.evaluation?.qualityScore ?? null,
        alg01Result.evaluation?.confidence ?? null,
        'SEMANTIC_SKIPPED',
        JSON.stringify(alg01Result.evaluation?.reasonCodes || []),
        nowIso,
      )
      db.prepare(`
        insert into progression_idempotency(
          user_id, idempotency_key, operation, request_hash, response_status, response_json, created_at
        ) values(?, ?, 'stage-submission', ?, ?, ?, ?)
      `).run(userId, key, requestHash, errStatus, JSON.stringify(errPayload), nowIso)
      db.exec('commit')
      return { status: errStatus, body: errPayload }
    } catch (err) {
      db.exec('rollback')
      throw err
    }
  }

  // 3. ALG-01 accepted; check whether Judge v2 (alg13-judge-v1) should run
  let semanticStatus = 'SEMANTIC_OFF'
  let checkedBy = 'keywords'
  let alg13Category = null
  let alg13QualityMul = null
  let finalState = alg01Result.state
  let finalRewards = { ...alg01Result.rewards }
  let attemptState = evaluatingState

  const fields = submission || (reflection ? { reflection } : {})
  const gate = found?.gate || getGateById(gateId)
  const stage = found?.quest || null
  const difficulty = currentState.settings?.difficulty || 'standard'
  const baseRewards = found?.quest?.rewards || {}
  const baseAttributes = found?.quest?.attributes || {}

  let rubric = scoreDeterministicFallback({
    fields,
    reflection,
    gate,
    stage,
    alg01Evaluation: alg01Result.evaluation,
    baseRewards,
    baseAttributes,
    difficulty,
  })

  let semanticConsent = false
  try {
    const sRow = db.prepare('select semantic_consent from user_settings where user_id=?').get(userId)
    semanticConsent = Boolean(sRow?.semantic_consent)
  } catch {
    semanticConsent = false
  }

  const approvalsReady = approvalOverride === false
    ? false
    : (approvalOverride === true || areSemanticDecisionsApproved())
  const flagOn = isSemanticRewardsEnabled(env)
  const rawProvider = typeof getSemanticProvider === 'function' ? getSemanticProvider() : null
  const injectedJudgeV2 = rawProvider && typeof rawProvider.evaluate === 'function' ? rawProvider : null
  const hasKey = Boolean(typeof env?.GEMINI_API_KEY === 'string' && env.GEMINI_API_KEY.trim())
  const providerAvailable = Boolean(injectedJudgeV2 || hasKey)

  if (!flagOn) {
    semanticStatus = 'SEMANTIC_OFF'
  } else if (!approvalsReady) {
    semanticStatus = 'SEMANTIC_APPROVAL_PENDING'
  } else if (!semanticConsent) {
    semanticStatus = 'SEMANTIC_CONSENT_OFF'
  } else if (!providerAvailable) {
    semanticStatus = 'SEMANTIC_NOT_CONFIGURED'
  } else {
    const gateRecord = currentState.progress?.gates?.[gateId]
    const others = gate?.days && gateRecord?.days
      ? gate.days.filter((d) => d.id !== questId).map((d) => gateRecord.days[d.day]?.reflection || '')
      : []

    try {
      // Deterministic pre-model copy-paste detection runs first
      const cp = detectDeterministicCopyPaste({ fields, gate, stage, others })
      let judgeV2Res
      let rawV2ForRubric
      if (cp.detected) {
        judgeV2Res = {
          verdict: 'needs-revision',
          category: 'copy-paste',
          qualityMul: 0,
          reasonCodes: ['COPY_PASTE'],
        }
        rawV2ForRubric = { onTopic: false, reasonCodes: ['COPY_PASTE'] }
      } else {
        const judgeV2 = injectedJudgeV2 || createGeminiJudgeV2({ env })
        const rawV2 = await judgeV2.evaluate({ gate, stage, fields })
        judgeV2Res = evaluateJudgeV2Result(rawV2)
        rawV2ForRubric = rawV2
      }

      rubric = scoreFromJudgeV2(rawV2ForRubric, {
        baseRewards,
        baseAttributes,
        difficulty,
      })

      alg13Category = judgeV2Res.category
      alg13QualityMul = rubric.multiplier
      semanticStatus = 'SEMANTIC_SCORED'
      checkedBy = 'semantic'

      if (judgeV2Res.verdict === 'needs-revision' || rubric.verdict === 'revise') {
        attemptState = transitionStageAttempt(evaluatingState, 'EVALUATION_NEEDS_REVISION').state
        const revPayload = {
          ok: false,
          error: 'needs-revision',
          decision: 'NEEDS_REVISION',
          attemptState,
          alg13Category,
          alg13QualityMul: 0,
          rubric,
          rewards: { xp: 0, cp: 0, ap: 0 },
          checkedBy,
          semanticStatus,
        }
        const nowIso = clk.iso()
        db.exec('begin immediate')
        try {
          db.prepare(`
            insert into stage_evaluations(
              id, user_id, gate_id, quest_id, attempt_state, decision,
              alg01_score, alg01_confidence, alg13_category, alg13_quality_mul,
              semantic_status, reason_codes_json, created_at
            ) values(?, ?, ?, ?, ?, 'NEEDS_REVISION', ?, ?, ?, 0, ?, ?, ?)
          `).run(
            crypto.randomUUID(),
            userId,
            gateId,
            questId,
            attemptState,
            alg01Result.evaluation?.qualityScore ?? null,
            alg01Result.evaluation?.confidence ?? null,
            alg13Category,
            semanticStatus,
            JSON.stringify(judgeV2Res.reasonCodes || ['OFF_TOPIC']),
            nowIso,
          )
          db.prepare(`
            insert into progression_idempotency(
              user_id, idempotency_key, operation, request_hash, response_status, response_json, created_at
            ) values(?, ?, 'stage-submission', ?, 422, ?, ?)
          `).run(userId, key, requestHash, JSON.stringify(revPayload), nowIso)
          db.exec('commit')
          return { status: 422, body: revPayload }
        } catch (err) {
          db.exec('rollback')
          throw err
        }
      } else {
        const adjustedXp = rubric.rewards.xp
        if (adjustedXp !== finalRewards.xp) {
          const deltaXp = adjustedXp - (finalRewards.xp || 0)
          finalState.player.xp = Math.max(0, (finalState.player.xp || 0) + deltaXp)
          finalRewards.xp = adjustedXp
        }
        for (const [resKey, val] of Object.entries(rubric.rewards.resources || {})) {
          if (val > 0) {
            const prev = Number(finalRewards[resKey]) || 0
            const delta = val - prev
            if (delta !== 0) {
              finalState.player[resKey] = Math.max(0, (finalState.player[resKey] || 0) + delta)
              finalRewards[resKey] = val
            }
          }
        }
        if (Object.keys(rubric.rewards.attributes || {}).length > 0) {
          finalRewards.attributes = { ...rubric.rewards.attributes }
          finalState.player.attributes = { ...(finalState.player.attributes || {}) }
          for (const [attr, deltaVal] of Object.entries(rubric.rewards.attributes)) {
            finalState.player.attributes[attr] = Math.max(0, (Number(finalState.player.attributes[attr]) || 0) + deltaVal)
          }
        }
      }
    } catch {
      // Fallback to ALG-01 rewards with status code and deterministic rubric
      checkedBy = 'keywords'
      semanticStatus = 'SEMANTIC_PROVIDER_UNAVAILABLE'
    }
  }

  // 4. Transition state machine: evaluating -> accepted -> rewarded
  const acc = transitionStageAttempt(evaluatingState, 'EVALUATION_ACCEPTED')
  const rew = transitionStageAttempt(acc.state, 'AWARD_REWARD')
  attemptState = rew.state

  const dayNum = found?.quest?.day
  if (dayNum && finalState.progress?.gates?.[gateId]?.days?.[dayNum]) {
    finalState.progress.gates[gateId].days[dayNum] = {
      ...finalState.progress.gates[gateId].days[dayNum],
      semanticEvaluation: {
        tier: rubric.tier,
        overallScore: rubric.overallScore,
        checkedBy,
        rubric,
      },
    }
  }

  // Ensure sealed stage reflection is recorded once in progress.reflections with pathway, gateTitle, stage, tier & overallScore
  if (Array.isArray(finalState.progress?.reflections)) {
    const pathway = gate?.arcana || (typeof gateId === 'string' ? gateId.split('-')[0] : null)
    const seenKeys = new Set()
    finalState.progress.reflections = finalState.progress.reflections
      .map((entry) => {
        if (entry?.questId === questId) {
          return {
            ...entry,
            pathway,
            gateTitle: gate?.name || entry.gateTitle || '',
            stage: dayNum || entry.stage || null,
            tier: rubric.tier,
            overallScore: rubric.overallScore,
          }
        }
        return entry
      })
      .filter((entry) => {
        if (!entry) return false
        const dedupeKey = entry.gateId && (entry.stage || entry.questId)
          ? `${entry.gateId}::${entry.stage || entry.questId}::${entry.dateKey || ''}`
          : entry.questId
            ? `quest::${entry.questId}`
            : `text::${entry.dateKey || ''}::${entry.gateId || ''}::${String(entry.text || '').trim().toLowerCase()}`
        if (seenKeys.has(dedupeKey)) return false
        seenKeys.add(dedupeKey)
        return true
      })
  }

  const submissionId = crypto.randomUUID()
  const nowIso = clk.iso()
  const okPayload = {
    ok: true,
    submissionId,
    gateId,
    questId,
    attemptState,
    decision: 'ACCEPTED',
    rewards: finalRewards,
    level: levelFromXp(finalState.player?.xp || 0),
    player: {
      xp: finalState.player?.xp || 0,
      cp: finalState.player?.cp || 0,
      ap: finalState.player?.ap || 0,
      mp: finalState.player?.mp || 0,
      sp: finalState.player?.sp || 0,
      dp: finalState.player?.dp || 0,
      kp: finalState.player?.kp || 0,
    },
    evaluation: alg01Result.evaluation || null,
    rubric,
    alg13Category,
    alg13QualityMul,
    checkedBy,
    semanticStatus,
    ...(isServerProgressionEnabled(env)
      ? { state: { player: finalState.player, progress: finalState.progress } }
      : {}),
  }

  db.exec('begin immediate')
  try {
    const race = db.prepare('select request_hash, response_status, response_json from progression_idempotency where user_id=? and idempotency_key=?').get(userId, key)
    if (race) {
      db.exec('commit')
      if (race.request_hash !== requestHash) return { status: 409, body: { error: 'idempotency-conflict' } }
      return { status: race.response_status, body: { ...JSON.parse(race.response_json), idempotentReplay: true } }
    }

    db.prepare(`
      update progression_state
      set state_json=?, revision=revision+1, updated_at=?
      where user_id=?
    `).run(JSON.stringify(finalState), nowIso, userId)

    db.prepare(`
      insert into reward_ledger(
        id, user_id, submission_id, entry_type, gate_id, quest_id,
        xp, cp, ap, mp, sp, dp, kp, metadata_json, created_at
      ) values(?, ?, ?, 'STAGE_REWARD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      userId,
      submissionId,
      gateId,
      questId,
      Number(finalRewards.xp) || 0,
      Number(finalRewards.cp) || 0,
      Number(finalRewards.ap) || 0,
      Number(finalRewards.mp) || 0,
      Number(finalRewards.sp) || 0,
      Number(finalRewards.dp) || 0,
      Number(finalRewards.kp) || 0,
      JSON.stringify({
        semanticStatus,
        alg13Category,
        alg13QualityMul,
        tier: rubric.tier,
        overallScore: rubric.overallScore,
        checkedBy,
      }),
      nowIso,
    )

    db.prepare(`
      insert into stage_evaluations(
        id, user_id, gate_id, quest_id, attempt_state, decision,
        alg01_score, alg01_confidence, alg13_category, alg13_quality_mul,
        semantic_status, reason_codes_json, created_at
      ) values(?, ?, ?, ?, ?, 'ACCEPTED', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      userId,
      gateId,
      questId,
      attemptState,
      alg01Result.evaluation?.qualityScore ?? null,
      alg01Result.evaluation?.confidence ?? null,
      alg13Category,
      alg13QualityMul,
      semanticStatus,
      JSON.stringify(alg01Result.evaluation?.reasonCodes || []),
      nowIso,
    )

    db.prepare(`
      insert into progression_idempotency(
        user_id, idempotency_key, operation, request_hash, response_status, response_json, created_at
      ) values(?, ?, 'stage-submission', ?, 200, ?, ?)
    `).run(userId, key, requestHash, JSON.stringify(okPayload), nowIso)

    db.exec('commit')
    const acceptedCount = db.prepare("select count(*) as c from stage_evaluations where user_id=? and decision='ACCEPTED'").get(userId)?.c || 0
    if (acceptedCount === 1) {
      await notifyAdminEvent({
        db,
        delivery,
        eventId: `progression.first-stage-accepted:${userId}`,
        kind: 'progression.first-stage-accepted',
        userId,
        clock: clk,
        env,
      })
    }
    return { status: 200, body: okPayload }
  } catch (err) {
    db.exec('rollback')
    throw err
  }
}

const QUEST_SLOTS = ['morning', 'afternoon', 'evening']

function isMorningCanonicallyDone(state, dateKey, planItem) {
  if (!planItem) return false
  const arcana = state.player?.currentArcana || 'beast'
  const gates = state.progress?.gates || {}
  const activeGateId = Object.keys(gates).find((id) => gates[id]?.unlocked && !gates[id]?.completedAt) || `${arcana}-01`
  const gateRecord = gates[activeGateId]
  const gate = getGateById(activeGateId)
  if (!gateRecord || !gate) return false
  if (planItem.kind === 'boss') return Boolean(gateRecord.bossCompletedAt)
  const found = getQuest(gate.id, planItem.id)
  if (found?.kind === 'day' && found.quest?.day) {
    return Boolean(gateRecord.days?.[found.quest.day]?.completedAt || gateRecord.days?.[found.quest.day]?.completedDate === dateKey)
  }
  return false
}

function buildQuestSlot(slot, planItem, dateKey, state, nowIso) {
  const durationMinutes = Math.max(1, Number(planItem.minutes) || 15)
  const minDurationSeconds = Math.max(60, Math.round(durationMinutes * 60 * 0.8))
  const completedToday = slot === 'morning' && isMorningCanonicallyDone(state, dateKey, planItem)
  const proposedRewardXp = slot === 'afternoon'
    ? SIDE_QUEST_REWARD_PROPOSAL.afternoonBaseXp
    : slot === 'evening'
      ? SIDE_QUEST_REWARD_PROPOSAL.eveningBaseXp
      : 0

  return {
    questId: planItem.id,
    slot,
    kind: planItem.kind || (slot === 'morning' ? 'main' : 'secondary'),
    title: planItem.title || '',
    task: planItem.task || '',
    source: planItem.source || null,
    whyThisQuest: planItem.whyThisQuest || null,
    dateKey,
    status: completedToday ? 'completed' : 'suggested',
    durationMinutes,
    minDurationSeconds,
    acceptedAt: null,
    startedAt: null,
    deadlineAt: null,
    completedAt: completedToday ? nowIso : null,
    lapsedAt: null,
    reEntryAt: null,
    rewardPendingApproval: slot !== 'morning',
    proposedRewardXp,
    awardedXp: 0,
  }
}

function insertQuestLedgerEvent(db, { userId, entryType, questId, metadata, createdAt }) {
  db.prepare(`
    insert into reward_ledger(
      id, user_id, submission_id, entry_type, gate_id, quest_id,
      xp, cp, ap, mp, sp, dp, kp, metadata_json, created_at
    ) values(?, ?, null, ?, null, ?, 0, 0, 0, 0, 0, 0, 0, ?, ?)
  `).run(
    crypto.randomUUID(),
    userId,
    entryType,
    questId || null,
    JSON.stringify(metadata || {}),
    createdAt,
  )
}

function collectLapsedQuests(state, currentDateKey) {
  const dailyQuests = state.progress?.dailyQuests
  if (!dailyQuests || typeof dailyQuests !== 'object') return []
  const lapsed = []
  for (const [dKey, slots] of Object.entries(dailyQuests)) {
    if (dKey >= currentDateKey || !slots || typeof slots !== 'object') continue
    for (const slotName of QUEST_SLOTS) {
      const q = slots[slotName]
      if (q && (q.status === 'lapsed' || q.status === 're-entry')) {
        lapsed.push(q)
      }
    }
  }
  return lapsed.sort((a, b) => String(b.dateKey).localeCompare(String(a.dateKey))).slice(0, 6)
}

export function reconcileDailyQuests(db, userId, inputState, clock, { inTransaction = false, timeZone = null } = {}) {
  const clk = asClock(clock)
  const nowIso = clk.iso()
  const tz = canonicalTimeZone(timeZone) || getPlayerTimeZone(db, userId, inputState)
  const todayKey = dateKeyInTimeZone(clk.now(), tz)
  const state = structuredClone(inputState)
  if (!state.progress || typeof state.progress !== 'object') state.progress = {}
  if (!state.progress.dailyQuests || typeof state.progress.dailyQuests !== 'object') {
    state.progress.dailyQuests = {}
  }

  let changed = false
  const lapsedEvents = []

  // 1. Lazy lapse on read for any prior day's suggested or active quests
  for (const [dKey, slots] of Object.entries(state.progress.dailyQuests)) {
    if (dKey >= todayKey || !slots || typeof slots !== 'object') continue
    for (const slotName of QUEST_SLOTS) {
      const slotObj = slots[slotName]
      if (!slotObj || (slotObj.status !== 'suggested' && slotObj.status !== 'active')) continue
      const sm = transitionDailyQuest(slotObj.status, 'LAPSE')
      if (sm.ok) {
        slotObj.status = sm.state
        slotObj.lapsedAt = nowIso
        changed = true
        lapsedEvents.push({
          questId: slotObj.questId,
          metadata: { slot: slotName, dateKey: dKey, reason: 'DAY_ROLLED_OVER' },
        })
      }
    }
  }

  // 2. Ensure today's quest slots exist
  const plan = generateDailyPlan(state, todayKey)
  if (!state.progress.dailyQuests[todayKey] || typeof state.progress.dailyQuests[todayKey] !== 'object') {
    state.progress.dailyQuests[todayKey] = {}
    changed = true
  }
  const todaySlots = state.progress.dailyQuests[todayKey]
  for (const slotName of QUEST_SLOTS) {
    const planItem = plan[slotName]
    if (planItem && !todaySlots[slotName]) {
      todaySlots[slotName] = buildQuestSlot(slotName, planItem, todayKey, state, nowIso)
      changed = true
    } else if (slotName === 'morning' && todaySlots.morning && todaySlots.morning.status !== 'completed') {
      if (planItem && isMorningCanonicallyDone(state, todayKey, planItem)) {
        todaySlots.morning.status = 'completed'
        todaySlots.morning.completedAt = nowIso
        changed = true
      }
    }
  }

  if (!changed) {
    const row = db.prepare('select revision from progression_state where user_id=?').get(userId)
    return { state, revision: row?.revision ?? 1, changed: false }
  }

  const persist = () => {
    db.prepare(`
      update progression_state
      set state_json=?, revision=revision+1, updated_at=?
      where user_id=?
    `).run(JSON.stringify(state), nowIso, userId)
    for (const ev of lapsedEvents) {
      insertQuestLedgerEvent(db, {
        userId,
        entryType: 'QUEST_LAPSED',
        questId: ev.questId,
        metadata: ev.metadata,
        createdAt: nowIso,
      })
    }
    const row = db.prepare('select revision from progression_state where user_id=?').get(userId)
    return { state, revision: row?.revision ?? 1, changed: true }
  }

  if (inTransaction) {
    return persist()
  }

  db.exec('begin immediate')
  try {
    const out = persist()
    db.exec('commit')
    return out
  } catch (err) {
    db.exec('rollback')
    throw err
  }
}

function checkQuestIdempotency(db, userId, key, operation, requestHash) {
  const existingReq = db.prepare(`
    select operation, request_hash, response_status, response_json
    from progression_idempotency where user_id=? and idempotency_key=?
  `).get(userId, key)
  if (!existingReq) return null
  if (existingReq.operation !== operation || existingReq.request_hash !== requestHash) {
    return { status: 409, body: { ok: false, error: 'idempotency-conflict' } }
  }
  return {
    status: existingReq.response_status,
    body: { ...JSON.parse(existingReq.response_json), idempotentReplay: true },
  }
}

export function acceptDailyQuestServer({ db, userId, idempotencyKey, body, clock }) {
  const clk = asClock(clock)
  if (!validIdempotencyKey(idempotencyKey)) {
    return { status: 400, body: { ok: false, error: 'invalid-idempotency-key' } }
  }
  const key = idempotencyKey.trim()
  const slot = typeof body?.slot === 'string' ? body.slot : ''
  if (!QUEST_SLOTS.includes(slot)) {
    return { status: 400, body: { ok: false, error: 'invalid-request', message: 'slot must be morning, afternoon, or evening.' } }
  }
  const ensured = ensureProgressionState(db, userId, clk)
  const timeZone = getPlayerTimeZone(db, userId, ensured.state)
  const todayKey = dateKeyInTimeZone(clk.now(), timeZone)
  const dateKey = typeof body?.dateKey === 'string' && body.dateKey ? body.dateKey : todayKey
  const requestHash = hashRequestPayload({ slot, dateKey })
  const cached = checkQuestIdempotency(db, userId, key, 'quest-accept', requestHash)
  if (cached) return cached

  db.exec('begin immediate')
  try {
    const rec = reconcileDailyQuests(db, userId, ensured.state, clk, { inTransaction: true, timeZone })
    const state = rec.state
    const slotObj = state.progress?.dailyQuests?.[dateKey]?.[slot]
    if (!slotObj) {
      db.exec('rollback')
      return { status: 404, body: { ok: false, error: 'quest-not-found' } }
    }
    const sm = transitionDailyQuest(slotObj.status, 'ACCEPT')
    if (!sm.ok) {
      db.exec('rollback')
      return { status: 409, body: { ok: false, error: 'INVALID_TRANSITION', status: slotObj.status } }
    }
    const nowIso = clk.iso()
    const deadlineAt = new Date(clk.nowMs() + (Number(slotObj.durationMinutes) || 15) * 60000).toISOString()
    slotObj.status = sm.state
    slotObj.acceptedAt = nowIso
    slotObj.startedAt = nowIso
    slotObj.deadlineAt = deadlineAt

    db.prepare(`
      update progression_state
      set state_json=?, revision=revision+1, updated_at=?
      where user_id=?
    `).run(JSON.stringify(state), nowIso, userId)
    insertQuestLedgerEvent(db, {
      userId,
      entryType: 'QUEST_ACCEPTED',
      questId: slotObj.questId,
      metadata: { slot, dateKey, startedAt: nowIso, deadlineAt },
      createdAt: nowIso,
    })
    const row = db.prepare('select revision from progression_state where user_id=?').get(userId)
    const okPayload = {
      ok: true,
      slot,
      dateKey,
      quest: slotObj,
      dailyQuests: state.progress.dailyQuests[todayKey] || {},
      lapsedQuests: collectLapsedQuests(state, todayKey),
      state: { player: state.player, progress: state.progress },
      revision: row?.revision ?? 1,
    }
    db.prepare(`
      insert into progression_idempotency(
        user_id, idempotency_key, operation, request_hash, response_status, response_json, created_at
      ) values(?, ?, 'quest-accept', ?, 200, ?, ?)
    `).run(userId, key, requestHash, JSON.stringify(okPayload), nowIso)
    db.exec('commit')
    return { status: 200, body: okPayload }
  } catch (err) {
    db.exec('rollback')
    throw err
  }
}

export function restartDailyQuestServer({ db, userId, idempotencyKey, body, clock }) {
  const clk = asClock(clock)
  if (!validIdempotencyKey(idempotencyKey)) {
    return { status: 400, body: { ok: false, error: 'invalid-idempotency-key' } }
  }
  const key = idempotencyKey.trim()
  const slot = typeof body?.slot === 'string' ? body.slot : ''
  const dateKey = typeof body?.dateKey === 'string' ? body.dateKey : ''
  if (!QUEST_SLOTS.includes(slot) || !dateKey) {
    return { status: 400, body: { ok: false, error: 'invalid-request', message: 'slot and dateKey are required.' } }
  }
  const ensured = ensureProgressionState(db, userId, clk)
  const timeZone = getPlayerTimeZone(db, userId, ensured.state)
  const todayKey = dateKeyInTimeZone(clk.now(), timeZone)
  const requestHash = hashRequestPayload({ slot, dateKey })
  const cached = checkQuestIdempotency(db, userId, key, 'quest-restart', requestHash)
  if (cached) return cached

  db.exec('begin immediate')
  try {
    const rec = reconcileDailyQuests(db, userId, ensured.state, clk, { inTransaction: true, timeZone })
    const state = rec.state
    const slotObj = state.progress?.dailyQuests?.[dateKey]?.[slot]
    if (!slotObj) {
      db.exec('rollback')
      return { status: 404, body: { ok: false, error: 'quest-not-found' } }
    }
    const sm = transitionDailyQuest(slotObj.status, 'RESTART')
    if (!sm.ok) {
      db.exec('rollback')
      return { status: 409, body: { ok: false, error: 'INVALID_TRANSITION', status: slotObj.status } }
    }
    const nowIso = clk.iso()
    slotObj.status = sm.state
    slotObj.reEntryAt = nowIso

    db.prepare(`
      update progression_state
      set state_json=?, revision=revision+1, updated_at=?
      where user_id=?
    `).run(JSON.stringify(state), nowIso, userId)
    insertQuestLedgerEvent(db, {
      userId,
      entryType: 'QUEST_RESTARTED',
      questId: slotObj.questId,
      metadata: { slot, dateKey, reEntryAt: nowIso },
      createdAt: nowIso,
    })
    const row = db.prepare('select revision from progression_state where user_id=?').get(userId)
    const okPayload = {
      ok: true,
      slot,
      dateKey,
      quest: slotObj,
      message: QUEST_COPY.reEntry,
      dailyQuests: state.progress.dailyQuests[todayKey] || {},
      lapsedQuests: collectLapsedQuests(state, todayKey),
      state: { player: state.player, progress: state.progress },
      revision: row?.revision ?? 1,
    }
    db.prepare(`
      insert into progression_idempotency(
        user_id, idempotency_key, operation, request_hash, response_status, response_json, created_at
      ) values(?, ?, 'quest-restart', ?, 200, ?, ?)
    `).run(userId, key, requestHash, JSON.stringify(okPayload), nowIso)
    db.exec('commit')
    return { status: 200, body: okPayload }
  } catch (err) {
    db.exec('rollback')
    throw err
  }
}

export function completeDailyQuestServer({ db, userId, idempotencyKey, body, clock }) {
  const clk = asClock(clock)
  if (!validIdempotencyKey(idempotencyKey)) {
    return { status: 400, body: { ok: false, error: 'invalid-idempotency-key' } }
  }
  const key = idempotencyKey.trim()
  const slot = typeof body?.slot === 'string' ? body.slot : ''
  if (!QUEST_SLOTS.includes(slot)) {
    return { status: 400, body: { ok: false, error: 'invalid-request', message: 'slot must be morning, afternoon, or evening.' } }
  }
  const ensured = ensureProgressionState(db, userId, clk)
  const timeZone = getPlayerTimeZone(db, userId, ensured.state)
  const todayKey = dateKeyInTimeZone(clk.now(), timeZone)
  const dateKey = typeof body?.dateKey === 'string' && body.dateKey ? body.dateKey : todayKey
  const requestHash = hashRequestPayload({ slot, dateKey })
  const cached = checkQuestIdempotency(db, userId, key, 'quest-complete', requestHash)
  if (cached) return cached

  db.exec('begin immediate')
  try {
    const rec = reconcileDailyQuests(db, userId, ensured.state, clk, { inTransaction: true, timeZone })
    const state = rec.state
    const slotObj = state.progress?.dailyQuests?.[dateKey]?.[slot]
    if (!slotObj) {
      db.exec('rollback')
      return { status: 404, body: { ok: false, error: 'quest-not-found' } }
    }
    if (slot === 'morning' && (slotObj.kind === 'main' || slotObj.kind === 'boss')) {
      db.exec('rollback')
      return { status: 400, body: { ok: false, error: 'stage-submission-required', message: 'Main gate stages complete through stage submission.' } }
    }
    const sm = transitionDailyQuest(slotObj.status, 'COMPLETE')
    if (!sm.ok) {
      db.exec('rollback')
      return { status: 409, body: { ok: false, error: 'INVALID_TRANSITION', status: slotObj.status } }
    }

    const startedMs = Date.parse(slotObj.startedAt)
    const elapsedMs = Number.isFinite(startedMs) ? clk.nowMs() - startedMs : 0
    const neededSeconds = Math.max(1, Number(slotObj.minDurationSeconds) || 60)
    const neededMs = neededSeconds * 1000
    if (elapsedMs < neededMs) {
      db.exec('rollback')
      const elapsedSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
      return {
        status: 422,
        body: {
          ok: false,
          error: 'too-short',
          code: 'QUEST_TOO_SHORT',
          elapsedSeconds,
          neededSeconds,
          remainingSeconds: Math.max(1, neededSeconds - elapsedSeconds),
          message: QUEST_COPY.tooShort,
        },
      }
    }

    const nowIso = clk.iso()
    slotObj.status = sm.state
    slotObj.completedAt = nowIso
    slotObj.awardedXp = 0

    db.prepare(`
      update progression_state
      set state_json=?, revision=revision+1, updated_at=?
      where user_id=?
    `).run(JSON.stringify(state), nowIso, userId)
    insertQuestLedgerEvent(db, {
      userId,
      entryType: 'QUEST_COMPLETED',
      questId: slotObj.questId,
      metadata: {
        slot,
        dateKey,
        rewardPendingApproval: Boolean(slotObj.rewardPendingApproval),
        proposedRewardXp: Number(slotObj.proposedRewardXp) || 0,
        awardedXp: 0,
      },
      createdAt: nowIso,
    })
    const row = db.prepare('select revision from progression_state where user_id=?').get(userId)
    const okPayload = {
      ok: true,
      slot,
      dateKey,
      quest: slotObj,
      rewardPendingApproval: Boolean(slotObj.rewardPendingApproval),
      proposedRewardXp: Number(slotObj.proposedRewardXp) || 0,
      awardedXp: 0,
      dailyQuests: state.progress.dailyQuests[todayKey] || {},
      lapsedQuests: collectLapsedQuests(state, todayKey),
      state: { player: state.player, progress: state.progress },
      revision: row?.revision ?? 1,
    }
    db.prepare(`
      insert into progression_idempotency(
        user_id, idempotency_key, operation, request_hash, response_status, response_json, created_at
      ) values(?, ?, 'quest-complete', ?, 200, ?, ?)
    `).run(userId, key, requestHash, JSON.stringify(okPayload), nowIso)
    db.exec('commit')
    return { status: 200, body: okPayload }
  } catch (err) {
    db.exec('rollback')
    throw err
  }
}
