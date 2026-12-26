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
import {
  detectDeterministicCopyPaste,
  evaluateJudgeV2Result,
} from '../../progression/semanticJudgeV2.js'
import { createGeminiJudgeV2 } from '../../geminiSemanticJudgeV2.js'
import { scoreDeterministicFallback, scoreFromJudgeV2 } from './scoring.js'
import { transitionStageAttempt } from './domain/stageAttemptMachine.js'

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

export function getSemanticGatesStatus({ db = null, userId = null, env = process.env, approvalOverride = null } = {}) {
  const approvalsOk = approvalOverride === true
    ? true
    : approvalOverride === false
      ? false
      : areSemanticDecisionsApproved()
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
  const dateKey = clk.iso().slice(0, 10)
  const hasSave = Boolean(
    db.prepare('select 1 from saves where user_id=?').get(userId)
    || db.prepare('select 1 from progression_state where user_id=?').get(userId),
  )
  const { state, revision, legacyImportedAt } = ensureProgressionState(db, userId, clk)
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
  approvalOverride = null,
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
  getSemanticProvider = null,
  approvalOverride = null,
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

  const dateKey = clk.iso().slice(0, 10)
  const { state: currentState } = ensureProgressionState(db, userId, clk)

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

  const approvalsReady = approvalOverride === true
    ? true
    : approvalOverride === false
      ? false
      : areSemanticDecisionsApproved()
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
    return { status: 200, body: okPayload }
  } catch (err) {
    db.exec('rollback')
    throw err
  }
}
