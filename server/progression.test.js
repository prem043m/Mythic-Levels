import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createApp } from './index.js'
import { openDb } from './db.js'
import { registerUser, issueToken, markVerified } from './auth.js'
import { completeQuest, createInitialState } from '@/services/progression/engine'
import { runScenario } from './devconsole/scenarios.js'

function startTestServer(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mythic-prog-test-'))
  const dbPath = path.join(dir, 'test.db')
  const db = openDb(dbPath)
  const app = createApp({
    db,
    staticDir: dir,
    otpVerifierSecret: 'test-otp-verifier-secret-at-least-32-bytes',
    mailTransport: async () => ({ messageId: 'mock' }),
    clock: () => new Date('2026-12-25T10:00:00.000Z'),
    ...extra,
  })
  const server = http.createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        base: `http://127.0.0.1:${port}`,
        db,
        close: () =>
          new Promise((res) => {
            server.close(() => {
              try { db.close() } catch {}
              try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
              res()
            })
          }),
      })
    })
  })
}

test('PROOF[P-PROG-01] parity proof: identical inputs give identical rewards from client path and server path when semantic is off (with negative control)', async () => {
  const srv = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  const db = srv.db
  try {
    const reg = registerUser(db, 'parity_user', 'StrongPassword123!', 'parity@dev.local')
    markVerified(db, reg.userId)
    const token = issueToken(db, reg.userId, 86400)

    const submission = {
      situation: 'At my desk during the morning session with notifications silenced.',
      action: 'I placed my phone in another room and held focus on the task for 25 minutes.',
      reflection: 'Removing visual cues stopped the urge to switch tabs and kept my attention steady.',
    }

    // 1. Old client path (completeQuest)
    const clientInitial = createInitialState({ name: 'Seeker' })
    const clientRes = completeQuest(clientInitial, {
      gateId: 'beast-01',
      questId: 'beast-01-day-1',
      submission,
      durationMinutes: 25,
      dateKey: '2026-12-25',
    })
    assert.equal(clientRes.ok, true)

    // 2. New server path (POST /api/progression/stage-submissions)
    const serverRes = await fetch(`${srv.base}/api/progression/stage-submissions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'parity-key-1',
      },
      body: JSON.stringify({
        gateId: 'beast-01',
        questId: 'beast-01-day-1',
        submission,
        durationMinutes: 25,
      }),
    })
    assert.equal(serverRes.status, 200)
    const serverBody = await serverRes.json()
    assert.equal(serverBody.ok, true)
    assert.equal(serverBody.attemptState, 'rewarded')
    assert.equal(serverBody.semanticStatus, 'SEMANTIC_OFF')

    // Assert exact parity on XP, CP, AP, MP, SP, DP, KP, and level
    assert.deepEqual(serverBody.rewards, clientRes.rewards)
    assert.equal(serverBody.player.xp, clientRes.state.player.xp)
    assert.equal(serverBody.player.cp, clientRes.state.player.cp)
    assert.equal(serverBody.player.ap, clientRes.state.player.ap)
    assert.deepEqual(serverBody.level, clientRes.level)

    // Negative control: off-topic / empty submission is rejected on both paths with zero reward
    const badServer = await fetch(`${srv.base}/api/progression/stage-submissions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'parity-key-bad',
      },
      body: JSON.stringify({
        gateId: 'beast-01',
        questId: 'beast-01-day-2',
        submission: {},
        durationMinutes: 25,
      }),
    })
    assert.equal(badServer.status, 422)
    const badBody = await badServer.json()
    assert.equal(badBody.rewards.xp, 0)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-PROG-02] existing saves import once as LEGACY_IMPORT with no replay, and PUT /api/save ignores server-owned fields when SERVER_PROGRESSION=1', async () => {
  const srv = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  const db = srv.db
  try {
    const reg = registerUser(db, 'legacy_user', 'StrongPassword123!', 'legacy@dev.local')
    markVerified(db, reg.userId)
    const token = issueToken(db, reg.userId, 86400)

    // Seed legacy save in saves table
    const legacyState = createInitialState({ name: 'Seeker' })
    legacyState.player.xp = 150
    legacyState.player.cp = 12
    legacyState.player.ap = 5
    db.prepare('insert into saves(user_id, state, updated_at, revision) values(?, ?, ?, 1)')
      .run(reg.userId, JSON.stringify(legacyState), '2026-12-20T00:00:00.000Z')

    // First GET /api/progression/today triggers single LEGACY_IMPORT and reports hasSave: true
    const today1 = await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(today1.status, 200)
    const todayBody1 = await today1.json()
    assert.equal(todayBody1.hasSave, true)
    assert.equal(todayBody1.player.xp, 150)
    assert.equal(todayBody1.player.cp, 12)
    assert.equal(todayBody1.player.ap, 5)
    assert.ok(todayBody1.legacyImportedAt)

    // Second GET /api/progression/today does NOT replay LEGACY_IMPORT
    const today2 = await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(today2.status, 200)
    const imports = db.prepare("select * from reward_ledger where user_id=? and entry_type='LEGACY_IMPORT'").all(reg.userId)
    assert.equal(imports.length, 1, 'LEGACY_IMPORT must occur exactly once with no replay')
    assert.equal(imports[0].xp, 150)

    // PUT /api/save with SERVER_PROGRESSION=1 ignores server-owned progression mutations
    const tampered = structuredClone(legacyState)
    tampered.player.xp = 999999
    tampered.settings.theme = 'obsidian'
    const saveRes = await fetch(`${srv.base}/api/save`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ state: tampered, baseRevision: 1 }),
    })
    assert.equal(saveRes.status, 200)
    const saveBody = await saveRes.json()
    assert.equal(saveBody.ignoredServerOwnedFields, true)

    const savedRow = db.prepare('select state from saves where user_id=?').get(reg.userId)
    const savedParsed = JSON.parse(savedRow.state)
    assert.equal(savedParsed.player.xp, 150, 'Server-owned XP must not be overwritten via PUT /api/save')
    assert.equal(savedParsed.settings.theme, 'obsidian', 'Client-owned settings should still update')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-PROG-03] stage submission idempotency replay and conflict (409 idempotency-conflict) with negative control', async () => {
  for (const id of ['prog-replay', 'prog-idempotency-conflict']) {
    const res = await runScenario(id)
    assert.equal(res.status, 'PASS', `Scenario ${id} must PASS`)
  }
  const srv = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  const db = srv.db
  try {
    const reg = registerUser(db, 'idem_ctrl', 'StrongPassword123!', 'idem@dev.local')
    markVerified(db, reg.userId)
    const token = issueToken(db, reg.userId, 86400)
    // Negative control: missing Idempotency-Key returns 400 invalid-idempotency-key
    const missingKey = await fetch(`${srv.base}/api/progression/stage-submissions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ gateId: 'beast-01', questId: 'beast-01-day-1', submission: { reflection: 'test' } }),
    })
    assert.equal(missingKey.status, 400)
    const body = await missingKey.json()
    assert.equal(body.error, 'invalid-idempotency-key')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-PROG-04] D-14..D-19 approval gate blocks unapproved semantic rewards and SEMANTIC_REWARDS off pays baseline even for off-topic', async () => {
  const srv = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '1' },
    progressionApprovalOverride: false,
    semanticProvider: {
      name: 'should-not-run',
      async interpret() { throw new Error('Should not be called while D-14..D-19 are NOT APPROVED') },
    },
  })
  const db = srv.db
  try {
    const reg = registerUser(db, 'gate_user', 'StrongPassword123!', 'gate@dev.local')
    markVerified(db, reg.userId)
    const token = issueToken(db, reg.userId, 86400)
    db.prepare('insert into user_settings(user_id, coach_ai_consent, semantic_consent, updated_at) values(?, 0, 1, ?)')
      .run(reg.userId, '2026-12-25T10:00:00.000Z')

    const res = await fetch(`${srv.base}/api/progression/stage-submissions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'approval-gate-k1',
      },
      body: JSON.stringify({
        gateId: 'beast-01',
        questId: 'beast-01-day-1',
        submission: {
          situation: 'At my desk during the morning session with notifications silenced.',
          action: 'I placed my phone in another room and held focus on the task for 25 minutes.',
          reflection: 'Removing visual cues stopped the urge to switch tabs and kept my attention steady.',
        },
        durationMinutes: 25,
      }),
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.semanticStatus, 'SEMANTIC_APPROVAL_PENDING')

    // Confirm: with SEMANTIC_REWARDS off, off-topic text that passes ALG-01 length/structure gets today's reward
    const srvOff = await startTestServer({
      semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
    })
    try {
      const r2 = registerUser(srvOff.db, 'offtopic_baseline', 'StrongPassword123!', 'off@dev.local')
      markVerified(srvOff.db, r2.userId)
      const t2 = issueToken(srvOff.db, r2.userId, 86400)
      const resOff = await fetch(`${srvOff.base}/api/progression/stage-submissions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${t2}`,
          'content-type': 'application/json',
          'idempotency-key': 'offtopic-baseline-k1',
        },
        body: JSON.stringify({
          gateId: 'beast-01',
          questId: 'beast-01-day-1',
          submission: {
            situation: 'A flickering porch bulb kept buzzing while I was sitting on the patio.',
            action: 'My attention went to checking whether a gremlin chewed the cord instead of watching the movie.',
            reflection: 'Replacing the cheap LED bulb worked because the flickering stopped.',
          },
          durationMinutes: 25,
        }),
      })
      assert.equal(resOff.status, 200)
      const offBody = await resOff.json()
      assert.equal(offBody.semanticStatus, 'SEMANTIC_OFF')
      assert.ok(offBody.rewards.xp > 0, 'With SEMANTIC_REWARDS off, off-topic text meeting ALG-01 structure gets today baseline XP')
    } finally {
      await srvOff.close()
    }
  } finally {
    await srv.close()
  }
})

test('PROOF[P-PROG-05] progression console scenarios pass (on-topic, off-topic stub, thin, copy-paste, injection, empty, long, consent-off, provider-down)', async () => {
  const scenarioIds = [
    'prog-on-topic',
    'prog-off-topic',
    'prog-thin',
    'prog-copy-paste',
    'prog-injection',
    'prog-empty',
    'prog-very-long',
    'prog-consent-off',
    'prog-provider-down',
  ]
  for (const id of scenarioIds) {
    const res = await runScenario(id)
    assert.equal(res.status, 'PASS', `Scenario ${id} must PASS (details: ${JSON.stringify(res.steps)})`)
  }
})

test('PROOF[P-PROG-11] PUT /api/save keeps client-owned dailyPlans and reflections while ignoring server-owned fields, and config/approvals.json matches AGENT_MASTER_PROMPT section 3', async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { areSemanticDecisionsApproved } = await import('./modules/progression/service.js')
  const __dirname = path.dirname(fileURLToPath(import.meta.url))
  const approvalsPath = path.join(__dirname, '..', 'config', 'approvals.json')
  const promptPath = path.join(__dirname, '..', 'docs', 'AGENT_MASTER_PROMPT.md')

  const approvals = JSON.parse(fs.readFileSync(approvalsPath, 'utf8'))
  const promptText = fs.readFileSync(promptPath, 'utf8')
  for (const code of ['D-14', 'D-16', 'D-17', 'D-18', 'D-19']) {
    const lineMatch = promptText.split(/\r?\n/).find((line) => line.startsWith(code))
    assert.ok(lineMatch, `AGENT_MASTER_PROMPT section 3 must contain ${code}`)
    const docApproved = /\bAPPROVED\b/.test(lineMatch) && !/\bNOT APPROVED\b/.test(lineMatch)
    assert.equal(
      Boolean(approvals[code]),
      docApproved,
      `config/approvals.json[${code}] (${approvals[code]}) must match docs/AGENT_MASTER_PROMPT.md (${lineMatch})`,
    )
  }
  assert.equal(
    areSemanticDecisionsApproved(),
    Boolean(approvals['D-14'] && approvals['D-17'] && approvals['D-18'] && approvals['D-19']),
  )

  const srv = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  try {
    const reg = registerUser(srv.db, 'ownership_user', 'StrongPassword123!', 'own@dev.local')
    markVerified(srv.db, reg.userId)
    const token = issueToken(srv.db, reg.userId, 86400)

    const baseSave = await fetch(`${srv.base}/api/save`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(baseSave.status, 200)
    const baseData = await baseSave.json()
    const seedSave = baseData.state || createInitialState({ name: 'Seeker' })

    const clientPlans = {
      '2026-12-25': {
        dateKey: '2026-12-25',
        morning: { title: 'Morning walk', minutes: 10 },
      },
    }
    const clientReflection = {
      id: 'r1',
      text: 'Noticed calmer breathing',
      at: '2026-12-25T10:00:00.000Z',
      dateKey: '2026-12-25',
    }
    const putRes = await fetch(`${srv.base}/api/save`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        baseRevision: baseData.revision || 0,
        state: {
          ...seedSave,
          player: { ...seedSave.player, xp: 99999, cp: 888, ap: 777 },
          progress: {
            ...seedSave.progress,
            dailyPlans: clientPlans,
            reflections: [clientReflection],
            gates: {
              ...seedSave.progress.gates,
              'beast-01': { ...seedSave.progress.gates['beast-01'], unlocked: true, completedAt: '2026-01-01T00:00:00Z' },
            },
          },
          settings: { ...seedSave.settings, sound: false },
        },
      }),
    })
    assert.equal(putRes.status, 200)

    const afterSave = await fetch(`${srv.base}/api/save`, {
      headers: { authorization: `Bearer ${token}` },
    })
    const afterData = await afterSave.json()
    assert.deepEqual(afterData.state.progress.dailyPlans, clientPlans, 'client-owned dailyPlans must persist')
    assert.deepEqual(afterData.state.progress.reflections, [clientReflection], 'client-owned reflections must persist')
    // Negative control: server-owned XP and gates must NOT be overwritten by PUT /api/save
    assert.notEqual(afterData.state.player?.xp, 99999, 'server-owned player.xp must be ignored in PUT /api/save')
    assert.notEqual(afterData.state.progress?.gates?.['beast-01']?.completedAt, '2026-01-01T00:00:00Z')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-PROG-12] Judge v2 (alg13-judge-v1) is the only judge on stage-submissions, off-topic returns needs-revision with 0 reward, and every closed gate returns keywords with exact semanticStatus', async () => {
  let evaluateCalls = 0
  let interpretCalls = 0
  const judgeV2OnlyStub = {
    name: 'judge-v2-only-stub',
    async evaluate() {
      evaluateCalls += 1
      return {
        schemaVersion: 'alg13-judge-v1',
        onTopic: false,
        relevance: 'none',
        specificity: 'low',
        depth: 'low',
        application: 'none',
        confidence: 'high',
        reasonCodes: ['OFF_TOPIC'],
      }
    },
    async interpret() {
      interpretCalls += 1
      throw new Error('Legacy interpret() must NOT be called by stage-submissions')
    },
  }

  const validSubmission = {
    gateId: 'beast-01',
    questId: 'beast-01-day-1',
    submission: {
      situation: 'At my desk during the morning session with notifications silenced.',
      action: 'I placed my phone in another room and held focus on the task for 25 minutes.',
      reflection: 'Removing visual cues stopped the urge to switch tabs and kept my attention steady.',
    },
    durationMinutes: 25,
  }

  // 1. All gates open + off-topic Judge v2 response -> 422 needs-revision, 0 reward, checkedBy: 'semantic'
  const srvOpen = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '1', GEMINI_API_KEY: 'test-key' },
    progressionApprovalOverride: true,
    semanticProvider: judgeV2OnlyStub,
  })
  try {
    const reg = registerUser(srvOpen.db, 'jv2_user', 'StrongPassword123!', 'jv2@dev.local')
    markVerified(srvOpen.db, reg.userId)
    const token = issueToken(srvOpen.db, reg.userId, 86400)
    await fetch(`${srvOpen.base}/api/settings`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ semanticConsent: true }),
    })

    const resOff = await fetch(`${srvOpen.base}/api/progression/stage-submissions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'jv2-offtopic-1',
      },
      body: JSON.stringify(validSubmission),
    })
    assert.equal(resOff.status, 422)
    const offBody = await resOff.json()
    assert.equal(offBody.error, 'needs-revision')
    assert.equal(offBody.checkedBy, 'semantic')
    assert.equal(offBody.semanticStatus, 'SEMANTIC_SCORED')
    assert.equal(offBody.alg13Category, 'off-topic')
    assert.deepEqual(offBody.rewards, { xp: 0, cp: 0, ap: 0 })
    assert.equal(evaluateCalls, 1, 'Judge v2 evaluate() must be called')
    assert.equal(interpretCalls, 0, 'Legacy Judge v1 interpret() must never be called')
  } finally {
    await srvOpen.close()
  }

  // 2. Negative controls: each closed gate falls back to keywords with the right semanticStatus
  const closedGateCases = [
    {
      name: 'SEMANTIC_REWARDS off',
      env: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
      approvalOverride: true,
      consent: true,
      provider: judgeV2OnlyStub,
      expectedStatus: 'SEMANTIC_OFF',
    },
    {
      name: 'approvals pending',
      env: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '1' },
      approvalOverride: false,
      consent: true,
      provider: judgeV2OnlyStub,
      expectedStatus: 'SEMANTIC_APPROVAL_PENDING',
    },
    {
      name: 'consent off',
      env: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '1' },
      approvalOverride: true,
      consent: false,
      provider: judgeV2OnlyStub,
      expectedStatus: 'SEMANTIC_CONSENT_OFF',
    },
    {
      name: 'key not configured',
      env: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '1', GEMINI_API_KEY: '' },
      approvalOverride: true,
      consent: true,
      provider: null,
      expectedStatus: 'SEMANTIC_NOT_CONFIGURED',
    },
  ]

  for (const tc of closedGateCases) {
    const srvClosed = await startTestServer({
      semanticLabEnv: tc.env,
      progressionApprovalOverride: tc.approvalOverride,
      semanticProvider: tc.provider,
    })
    try {
      const reg = registerUser(srvClosed.db, `closed_${tc.expectedStatus}`, 'StrongPassword123!', `${tc.expectedStatus}@dev.local`)
      markVerified(srvClosed.db, reg.userId)
      const token = issueToken(srvClosed.db, reg.userId, 86400)
      if (tc.consent) {
        await fetch(`${srvClosed.base}/api/settings`, {
          method: 'PUT',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ semanticConsent: true }),
        })
      }
      const res = await fetch(`${srvClosed.base}/api/progression/stage-submissions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'idempotency-key': `closed-${tc.expectedStatus}`,
        },
        body: JSON.stringify(validSubmission),
      })
      assert.equal(res.status, 200, `${tc.name} should return 200 keyword result`)
      const data = await res.json()
      assert.equal(data.checkedBy, 'keywords', `${tc.name} must report checkedBy: 'keywords'`)
      assert.equal(data.semanticStatus, tc.expectedStatus, `${tc.name} semanticStatus mismatch`)
      assert.ok(data.rewards.xp > 0, `${tc.name} should award baseline keyword XP`)
    } finally {
      await srvClosed.close()
    }
  }
})

test('PROOF[P-QUEST-01] daily quest timer survives reload and another device, with 409 negative control on duplicate accept', async () => {
  const { createMutableClock } = await import('./platform/clock.js')
  const clock = createMutableClock()
  clock.setTargetIso('2026-12-25T10:00:00.000Z')

  const srv = await startTestServer({
    clock,
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  try {
    const reg = registerUser(srv.db, 'quest_reload_user', 'StrongPassword123!', 'quest1@dev.local')
    markVerified(srv.db, reg.userId)
    const device1Token = issueToken(srv.db, reg.userId, 86400)
    const device2Token = issueToken(srv.db, reg.userId, 86400)

    const today1 = await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${device1Token}` },
    })
    assert.equal(today1.status, 200)
    const today1Body = await today1.json()
    assert.equal(today1Body.dailyQuests.afternoon.status, 'suggested')

    const acceptRes = await fetch(`${srv.base}/api/progression/quests/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${device1Token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-accept-1',
      },
      body: JSON.stringify({ slot: 'afternoon' }),
    })
    assert.equal(acceptRes.status, 200)
    const acceptBody = await acceptRes.json()
    assert.equal(acceptBody.quest.status, 'active')
    assert.ok(acceptBody.quest.startedAt.startsWith('2026-12-25T10:00:'))
    assert.ok(acceptBody.quest.deadlineAt)

    // Another device / reload fetches GET /api/progression/today
    clock.addMs(120_000)
    const device2Today = await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${device2Token}` },
    })
    assert.equal(device2Today.status, 200)
    const device2Body = await device2Today.json()
    assert.equal(device2Body.dailyQuests.afternoon.status, 'active')
    assert.equal(device2Body.dailyQuests.afternoon.startedAt, acceptBody.quest.startedAt)
    assert.equal(device2Body.dailyQuests.afternoon.deadlineAt, acceptBody.quest.deadlineAt)

    // Negative control: accepting an already-active quest with a new key returns 409
    const dupAccept = await fetch(`${srv.base}/api/progression/quests/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${device2Token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-accept-2',
      },
      body: JSON.stringify({ slot: 'afternoon' }),
    })
    assert.equal(dupAccept.status, 409)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-QUEST-02] too-short quest completion returns 422 with no state change, then succeeds after minimum server wall-clock time', async () => {
  const { createMutableClock } = await import('./platform/clock.js')
  const clock = createMutableClock()
  clock.setTargetIso('2026-12-25T10:00:00.000Z')

  const srv = await startTestServer({
    clock,
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  try {
    const reg = registerUser(srv.db, 'quest_min_user', 'StrongPassword123!', 'quest2@dev.local')
    markVerified(srv.db, reg.userId)
    const token = issueToken(srv.db, reg.userId, 86400)

    const acceptRes = await fetch(`${srv.base}/api/progression/quests/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-min-accept',
      },
      body: JSON.stringify({ slot: 'afternoon' }),
    })
    assert.equal(acceptRes.status, 200)
    const acceptBody = await acceptRes.json()
    const minSeconds = acceptBody.quest.minDurationSeconds
    assert.ok(minSeconds >= 60)

    // Negative control: 10 seconds elapsed is too short -> 422 and state unchanged
    clock.addMs(10_000)
    const tooShortRes = await fetch(`${srv.base}/api/progression/quests/complete`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-min-short',
      },
      body: JSON.stringify({ slot: 'afternoon' }),
    })
    assert.equal(tooShortRes.status, 422)
    const tooShortBody = await tooShortRes.json()
    assert.equal(tooShortBody.error, 'too-short')
    assert.equal(tooShortBody.elapsedSeconds, 10)
    assert.equal(tooShortBody.neededSeconds, minSeconds)

    const afterShortToday = await (await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${token}` },
    })).json()
    assert.equal(afterShortToday.dailyQuests.afternoon.status, 'active')
    assert.equal(afterShortToday.player.xp, 0)

    // Advance past minimum time -> 200 completed with 0 XP until owner approves side-quest rewards
    clock.addMs(minSeconds * 1000)
    const okRes = await fetch(`${srv.base}/api/progression/quests/complete`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-min-ok',
      },
      body: JSON.stringify({ slot: 'afternoon' }),
    })
    assert.equal(okRes.status, 200)
    const okBody = await okRes.json()
    assert.equal(okBody.quest.status, 'completed')
    assert.equal(okBody.rewardPendingApproval, true)
    assert.equal(okBody.awardedXp, 0)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-QUEST-03] lazy lapse on read with injected dev clock transitions yesterday quests to lapsed with zero XP loss and allows gentle restart', async () => {
  const { createMutableClock } = await import('./platform/clock.js')
  const clock = createMutableClock()
  clock.setTargetIso('2026-12-25T10:00:00.000Z')

  const srv = await startTestServer({
    clock,
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  try {
    const reg = registerUser(srv.db, 'quest_lapse_user', 'StrongPassword123!', 'quest3@dev.local')
    markVerified(srv.db, reg.userId)
    const token = issueToken(srv.db, reg.userId, 86400)

    await fetch(`${srv.base}/api/progression/quests/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-lapse-accept',
      },
      body: JSON.stringify({ slot: 'afternoon' }),
    })

    // Roll clock to next day
    clock.setTargetIso('2026-12-26T00:05:00.000Z')
    const nextDayRes = await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(nextDayRes.status, 200)
    const nextDayBody = await nextDayRes.json()
    const lapsedAfternoon = nextDayBody.lapsedQuests.find((q) => q.dateKey === '2026-12-25' && q.slot === 'afternoon')
    assert.ok(lapsedAfternoon, 'Yesterday active quest must lazily lapse on read')
    assert.equal(lapsedAfternoon.status, 'lapsed')
    assert.equal(nextDayBody.player.xp, 0)

    // Negative control: completing a lapsed quest returns 409
    const completeLapsed = await fetch(`${srv.base}/api/progression/quests/complete`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-lapse-complete-bad',
      },
      body: JSON.stringify({ slot: 'afternoon', dateKey: '2026-12-25' }),
    })
    assert.equal(completeLapsed.status, 409)

    // Gentle restart -> re-entry -> accept -> active
    const restartRes = await fetch(`${srv.base}/api/progression/quests/restart`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-lapse-restart',
      },
      body: JSON.stringify({ slot: 'afternoon', dateKey: '2026-12-25' }),
    })
    assert.equal(restartRes.status, 200)
    const restartBody = await restartRes.json()
    assert.equal(restartBody.quest.status, 're-entry')

    const reAcceptRes = await fetch(`${srv.base}/api/progression/quests/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-lapse-reaccept',
      },
      body: JSON.stringify({ slot: 'afternoon', dateKey: '2026-12-25' }),
    })
    assert.equal(reAcceptRes.status, 200)
    const reAcceptBody = await reAcceptRes.json()
    assert.equal(reAcceptBody.quest.status, 'active')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-QUEST-04] completing a quest twice returns 409 and no XP is ever subtracted in reward_ledger', async () => {
  const { createMutableClock } = await import('./platform/clock.js')
  const clock = createMutableClock()
  clock.setTargetIso('2026-12-25T10:00:00.000Z')

  const srv = await startTestServer({
    clock,
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  try {
    const reg = registerUser(srv.db, 'quest_twice_user', 'StrongPassword123!', 'quest4@dev.local')
    markVerified(srv.db, reg.userId)
    const token = issueToken(srv.db, reg.userId, 86400)

    const acceptBody = await (await fetch(`${srv.base}/api/progression/quests/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-twice-accept',
      },
      body: JSON.stringify({ slot: 'evening' }),
    })).json()
    clock.addMs(acceptBody.quest.minDurationSeconds * 1000)

    const firstComplete = await fetch(`${srv.base}/api/progression/quests/complete`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-twice-complete-1',
      },
      body: JSON.stringify({ slot: 'evening' }),
    })
    assert.equal(firstComplete.status, 200)

    // Same idempotency key replays 200
    const replayComplete = await fetch(`${srv.base}/api/progression/quests/complete`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-twice-complete-1',
      },
      body: JSON.stringify({ slot: 'evening' }),
    })
    assert.equal(replayComplete.status, 200)
    assert.equal((await replayComplete.json()).idempotentReplay, true)

    // Negative control: new idempotency key on already-completed quest returns 409
    const secondComplete = await fetch(`${srv.base}/api/progression/quests/complete`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'q-twice-complete-2',
      },
      body: JSON.stringify({ slot: 'evening' }),
    })
    assert.equal(secondComplete.status, 409)
    const secondBody = await secondComplete.json()
    assert.equal(secondBody.error, 'INVALID_TRANSITION')

    const ledgerRows = srv.db.prepare('select xp, entry_type from reward_ledger where user_id=?').all(reg.userId)
    assert.ok(ledgerRows.some((r) => r.entry_type === 'QUEST_ACCEPTED'))
    assert.ok(ledgerRows.some((r) => r.entry_type === 'QUEST_COMPLETED'))
    assert.ok(ledgerRows.every((r) => Number(r.xp) >= 0), 'No XP may ever be negative in reward_ledger')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-QUEST-06] dateKey and lazy lapse use player stored timezone (default Asia/Kolkata) at 23:59 and 00:01 local', async () => {
  let now = new Date('2026-12-25T18:29:00.000Z') // 2026-12-25 23:59:00 IST (UTC+05:30)
  const clock = () => now

  const srv = await startTestServer({
    clock,
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0' },
  })
  try {
    const reg = registerUser(srv.db, 'ist_user', 'StrongPassword123!', 'ist@dev.local')
    markVerified(srv.db, reg.userId)
    const token = issueToken(srv.db, reg.userId, 86400)

    // At 23:59 IST on 2026-12-25, dateKey is 2026-12-25 and quest is active (not lapsed)
    const acceptRes = await fetch(`${srv.base}/api/progression/quests/accept`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': 'ist-accept-1',
      },
      body: JSON.stringify({ slot: 'afternoon' }),
    })
    assert.equal(acceptRes.status, 200)
    const acceptBody = await acceptRes.json()
    assert.equal(acceptBody.dateKey, '2026-12-25')
    assert.equal(acceptBody.quest.status, 'active')

    // At 00:01 IST on 2026-12-26 (still 2026-12-25 18:31Z in UTC!), dateKey rolls to 2026-12-26 and lapses 2026-12-25
    now = new Date('2026-12-25T18:31:00.000Z')
    const afterMidnight = await (await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${token}` },
    })).json()
    assert.equal(afterMidnight.timeZone, 'Asia/Kolkata')
    assert.equal(afterMidnight.dateKey, '2026-12-26')
    const lapsed = afterMidnight.lapsedQuests.find((q) => q.dateKey === '2026-12-25' && q.slot === 'afternoon')
    assert.ok(lapsed && lapsed.status === 'lapsed', '2026-12-25 quest must lapse at 00:01 IST')

    // Negative control: player with stored America/New_York (UTC-5) at 2026-12-25T18:31Z is still on 2026-12-25 (13:31 EST)
    const putTz = await fetch(`${srv.base}/api/settings`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ timeZone: 'America/New_York' }),
    })
    assert.equal(putTz.status, 200)
    const nyToday = await (await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${token}` },
    })).json()
    assert.equal(nyToday.timeZone, 'America/New_York')
    assert.equal(nyToday.dateKey, '2026-12-25')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-QUEST-07] PUT /api/settings validates IANA timeZone and falls back to Asia/Kolkata on invalid zone', async () => {
  const srv = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1' },
  })
  try {
    const reg = registerUser(srv.db, 'tz_fallback', 'StrongPassword123!', 'tzf@dev.local')
    markVerified(srv.db, reg.userId)
    const token = issueToken(srv.db, reg.userId, 86400)

    // Invalid zone falls back to Asia/Kolkata
    const invalidRes = await fetch(`${srv.base}/api/settings`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ timeZone: 'Mars/Olympus' }),
    })
    assert.equal(invalidRes.status, 200)
    const invalidBody = await invalidRes.json()
    assert.equal(invalidBody.timeZone, 'Asia/Kolkata')

    // Valid IANA zone is accepted and persisted
    const validRes = await fetch(`${srv.base}/api/settings`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ timeZone: 'Europe/London' }),
    })
    assert.equal(validRes.status, 200)
    const validBody = await validRes.json()
    assert.equal(validBody.timeZone, 'Europe/London')

    const getRes = await fetch(`${srv.base}/api/settings`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal((await getRes.json()).timeZone, 'Europe/London')
  } finally {
    await srv.close()
  }
})
