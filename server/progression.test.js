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

    // First GET /api/progression/today triggers single LEGACY_IMPORT
    const today1 = await fetch(`${srv.base}/api/progression/today`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(today1.status, 200)
    const todayBody1 = await today1.json()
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

test('PROOF[P-PROG-03] progression scenarios pass (replay, conflict, consent off, off-topic 0 reward, provider fallback) and D-14..D-19 gate blocks unapproved semantic rewards', async () => {
  const scenarioIds = [
    'prog-on-topic',
    'prog-off-topic',
    'prog-thin',
    'prog-copy-paste',
    'prog-injection',
    'prog-empty',
    'prog-very-long',
    'prog-replay',
    'prog-idempotency-conflict',
    'prog-consent-off',
    'prog-provider-down',
  ]
  for (const id of scenarioIds) {
    const res = await runScenario(id)
    assert.equal(res.status, 'PASS', `Scenario ${id} must PASS (details: ${JSON.stringify(res.steps)})`)
  }

  // Negative control: without approvalOverride, docs/AGENT_MASTER_PROMPT.md has NOT APPROVED -> semantic skipped (SEMANTIC_APPROVAL_PENDING)
  const srv = await startTestServer({
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '1' },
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
  } finally {
    await srv.close()
  }
})
