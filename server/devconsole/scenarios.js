import http from 'node:http'
import crypto from 'node:crypto'
import { createApp } from '../index.js'
import { openDb } from '../db.js'
import { markVerified } from '../auth.js'
import { createInitialState } from '@/services/progression/engine'

async function executeStep({
  name,
  method,
  path,
  headers = {},
  body = null,
  expectedStatus = 200,
  baseUrl,
  steps,
}) {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`
  const started = Date.now()
  let actualStatus = 0
  let errorCode = null
  let requestId = null
  let responseData = null

  try {
    const res = await fetch(url, {
      method,
      headers: {
        ...(body !== null ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== null ? JSON.stringify(body) : undefined,
    })
    actualStatus = res.status
    requestId = res.headers.get('x-request-id') || null
    errorCode = res.headers.get('x-error-code') || null
    try {
      responseData = await res.json()
      if (responseData?.error) {
        if (typeof responseData.error === 'object') {
          errorCode = responseData.error.code || errorCode
          requestId = responseData.error.requestId || requestId
        } else if (typeof responseData.error === 'string') {
          errorCode = errorCode || responseData.error.toUpperCase().replace(/[^A-Z0-9]+/g, '_')
        }
      }
    } catch {
      // Non-JSON response
    }
  } catch (err) {
    actualStatus = 0
    errorCode = 'NETWORK_ERROR'
  }

  const passed = actualStatus === expectedStatus
  const durationMs = Date.now() - started

  const stepObj = {
    name,
    status: passed ? 'PASS' : 'FAIL',
    method,
    path,
    expectedStatus,
    actualStatus,
    errorCode,
    requestId,
    durationMs,
    details: passed
      ? `Completed in ${durationMs}ms (status ${actualStatus})`
      : `Expected ${expectedStatus}, received ${actualStatus} (code: ${errorCode || 'NONE'}, reqId: ${requestId || 'NONE'})`,
  }

  steps.push(stepObj)
  return { passed, responseData, status: actualStatus, stepObj }
}

export const stubSemanticProvider = {
  name: 'stub-semantic-provider',
  async interpret() {
    return {
      schemaVersion: 'semantic-output-v1',
      action: {
        status: 'COMPLETED',
        evidence: [{ field: 'action', quote: 'I listened carefully before responding to the person.' }],
      },
      requirements: [],
    }
  },
}

export async function runScenario(scenarioId, { db: externalDb = null, clock = null, baseUrl = null } = {}) {
  const steps = []
  const startTime = Date.now()

  // Each scenario runs on a clean, isolated throwaway in-memory database
  // This guarantees 100% scenario isolation and zero leftover accounts
  const scenarioDb = externalDb || openDb(':memory:')
  let server = null
  let scenarioBaseUrl = baseUrl

  if (!scenarioBaseUrl) {
    const app = createApp({
      db: scenarioDb,
      otpVerifierSecret: 'test-otp-verifier-secret-at-least-32-bytes',
      mailTransport: async () => ({ messageId: 'mock' }),
      semanticDailyUserCap: 20,
      semanticProvider: stubSemanticProvider,
    })
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    scenarioBaseUrl = `http://127.0.0.1:${server.address().port}`
  }

  try {
    if (scenarioId === 'auth-happy-path') {
      const u = `scenario_auth_${Date.now()}`
      const p = 'StrongPass123!'
      const e = `${u}@dev.local`

      // 1. Register
      await executeStep({
        name: 'Register new account',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u, password: p, email: e },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // 2. Mark verified
      const userRow = scenarioDb.prepare('select id from users where username=?').get(u)
      if (userRow?.id) {
        markVerified(scenarioDb, userRow.id)
      }

      // 3. Login
      const rLog = await executeStep({
        name: 'Sign in with credentials',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: p },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token = rLog.responseData?.token

      // 4. Fetch profile (/api/me)
      await executeStep({
        name: 'Fetch profile with bearer token',
        method: 'GET',
        path: '/api/me',
        headers: { authorization: `Bearer ${token}` },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // 5. Logout
      await executeStep({
        name: 'Sign out and revoke session',
        method: 'POST',
        path: '/api/auth/logout',
        headers: { authorization: `Bearer ${token}` },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // 6. Confirm revoked token rejected
      await executeStep({
        name: 'Confirm revoked token rejected',
        method: 'GET',
        path: '/api/me',
        headers: { authorization: `Bearer ${token}` },
        expectedStatus: 401,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'auth-negative-controls') {
      const u = `scenario_neg_${Date.now()}`
      const p = 'CorrectPass123!'
      const e = `${u}@dev.local`

      await executeStep({
        name: 'Register unverified account',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u, password: p, email: e },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'Reject invalid password',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: 'WrongPassword999!' },
        expectedStatus: 401,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      const rLog = await executeStep({
        name: 'Login unverified account',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: p },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token = rLog.responseData?.token

      await executeStep({
        name: 'Gate unverified account on Coach route',
        method: 'POST',
        path: '/api/coach',
        headers: { authorization: `Bearer ${token}` },
        body: { question: 'What is this rule about?', gateId: 'beast-02' },
        expectedStatus: 403,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'forgot-reset') {
      const u = `scenario_reset_${Date.now()}`
      const p1 = 'FirstPass123!'
      const p2 = 'SecondPass123!'
      const e = `${u}@dev.local`

      await executeStep({
        name: 'Register test account',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u, password: p1, email: e },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'Request password reset',
        method: 'POST',
        path: '/api/auth/forgot',
        body: { email: e },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      const user = scenarioDb.prepare('select id from users where username=?').get(u)
      let resetToken = 'dummy'
      if (user?.id) {
        const raw = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
        const hash = crypto.createHash('sha256').update(raw).digest('hex')
        scenarioDb.prepare('update email_tokens set hash=? where user_id=? and purpose=?').run(hash, user.id, 'reset')
        resetToken = raw
      }

      await executeStep({
        name: 'Complete password reset with token',
        method: 'POST',
        path: '/api/auth/reset',
        body: { token: resetToken, password: p2 },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'Old password fails login',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: p1 },
        expectedStatus: 401,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'New password succeeds login',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: p2 },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'commitment-lifecycle') {
      const u1 = `scenario_comm1_${Date.now()}`
      const p1 = 'CommPass123!'
      const e1 = `${u1}@dev.local`

      await executeStep({
        name: 'Register verified player 1',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u1, password: p1, email: e1 },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const user1 = scenarioDb.prepare('select id from users where username=?').get(u1)
      if (user1?.id) markVerified(scenarioDb, user1.id)

      const rLog1 = await executeStep({
        name: 'Login player 1',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u1, password: p1 },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token1 = rLog1.responseData?.token

      // 0. Initialize player 1 save
      await executeStep({
        name: 'Initialize player 1 save',
        method: 'PUT',
        path: '/api/save',
        headers: { authorization: `Bearer ${token1}` },
        body: { baseRevision: 0, state: createInitialState({ name: u1 }) },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // 1. Accept commitment
      const rAcc = await executeStep({
        name: 'Accept commitment (24h deadline)',
        method: 'POST',
        path: '/api/commitments',
        headers: {
          authorization: `Bearer ${token1}`,
          'idempotency-key': `idem-acc-${Date.now()}`,
        },
        body: {
          gateId: 'beast-01',
          questId: 'beast-01-day-1',
          durationHours: 24,
          timeZone: 'UTC',
        },
        expectedStatus: 201,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const commitmentId = rAcc.responseData?.commitment?.id

      // 2. Extend commitment
      await executeStep({
        name: 'Extend active commitment (+24h)',
        method: 'POST',
        path: `/api/commitments/${commitmentId}/extend`,
        headers: {
          authorization: `Bearer ${token1}`,
          'idempotency-key': `idem-ext-${Date.now()}`,
        },
        body: { extensionHours: 24 },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // 3. Complete commitment
      await executeStep({
        name: 'Report completion on-time',
        method: 'POST',
        path: `/api/commitments/${commitmentId}/complete`,
        headers: {
          authorization: `Bearer ${token1}`,
          'idempotency-key': `idem-cmp-${Date.now()}`,
        },
        body: {},
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // 4. Second player tests abandon (no-shame)
      const u2 = `scenario_comm2_${Date.now()}`
      await executeStep({
        name: 'Register player 2 for abandon test',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u2, password: p1, email: `${u2}@dev.local` },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const user2 = scenarioDb.prepare('select id from users where username=?').get(u2)
      if (user2?.id) markVerified(scenarioDb, user2.id)

      const rLog2 = await executeStep({
        name: 'Login player 2',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u2, password: p1 },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token2 = rLog2.responseData?.token

      // Initialize player 2 save
      await executeStep({
        name: 'Initialize player 2 save',
        method: 'PUT',
        path: '/api/save',
        headers: { authorization: `Bearer ${token2}` },
        body: { baseRevision: 0, state: createInitialState({ name: u2 }) },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      const rAcc2 = await executeStep({
        name: 'Player 2 accepts commitment',
        method: 'POST',
        path: '/api/commitments',
        headers: {
          authorization: `Bearer ${token2}`,
          'idempotency-key': `idem-acc2-${Date.now()}`,
        },
        body: {
          gateId: 'beast-01',
          questId: 'beast-01-day-1',
          durationHours: 24,
          timeZone: 'UTC',
        },
        expectedStatus: 201,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const comm2Id = rAcc2.responseData?.commitment?.id

      await executeStep({
        name: 'Abandon active commitment (no-shame)',
        method: 'POST',
        path: `/api/commitments/${comm2Id}/abandon`,
        headers: {
          authorization: `Bearer ${token2}`,
          'idempotency-key': `idem-abn-${Date.now()}`,
        },
        body: {},
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // 5. Third player tests recover after missed deadline
      const u3 = `scenario_comm3_${Date.now()}`
      await executeStep({
        name: 'Register player 3 for recover test',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u3, password: p1, email: `${u3}@dev.local` },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const user3 = scenarioDb.prepare('select id from users where username=?').get(u3)
      if (user3?.id) markVerified(scenarioDb, user3.id)

      const rLog3 = await executeStep({
        name: 'Login player 3',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u3, password: p1 },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token3 = rLog3.responseData?.token

      await executeStep({
        name: 'Initialize player 3 save',
        method: 'PUT',
        path: '/api/save',
        headers: { authorization: `Bearer ${token3}` },
        body: { baseRevision: 0, state: createInitialState({ name: u3 }) },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      const rAcc3 = await executeStep({
        name: 'Player 3 accepts initial commitment',
        method: 'POST',
        path: '/api/commitments',
        headers: {
          authorization: `Bearer ${token3}`,
          'idempotency-key': `idem-acc3-${Date.now()}`,
        },
        body: {
          gateId: 'beast-01',
          questId: 'beast-01-day-1',
          durationHours: 24,
          timeZone: 'UTC',
        },
        expectedStatus: 201,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const comm3Id = rAcc3.responseData?.commitment?.id

      // Reconcile commitment 3 to MISSED by placing accepted_at and deadline_at in the past
      scenarioDb.prepare("update commitments set status='MISSED', accepted_at='2020-01-01T00:00:00.000Z', deadline_at='2020-01-02T00:00:00.000Z' where id=?").run(comm3Id)

      await executeStep({
        name: 'Player 3 recovers from missed commitment',
        method: 'POST',
        path: `/api/commitments/${comm3Id}/recover`,
        headers: {
          authorization: `Bearer ${token3}`,
          'idempotency-key': `idem-rec-${Date.now()}`,
        },
        body: {
          gateId: 'beast-01',
          questId: 'beast-01-day-1',
          durationHours: 24,
          timeZone: 'UTC',
        },
        expectedStatus: 201,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'save-conflict') {
      const u = `scenario_save_${Date.now()}`
      const p = 'SavePass123!'
      const e = `${u}@dev.local`

      await executeStep({
        name: 'Register player',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u, password: p, email: e },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      const rLog = await executeStep({
        name: 'Login player',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: p },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token = rLog.responseData?.token

      // Save at baseRevision: 0
      await executeStep({
        name: 'First device save (rev 0 -> 1)',
        method: 'PUT',
        path: '/api/save',
        headers: { authorization: `Bearer ${token}` },
        body: { baseRevision: 0, state: createInitialState({ name: u }) },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      // Stale save with baseRevision: 0 returns 409
      await executeStep({
        name: 'Second device save with stale revision (expected 409)',
        method: 'PUT',
        path: '/api/save',
        headers: { authorization: `Bearer ${token}` },
        body: { baseRevision: 0, state: createInitialState({ name: u }) },
        expectedStatus: 409,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'idempotency-replay') {
      const u = `scenario_idem_${Date.now()}`
      const p = 'IdemPass123!'
      const e = `${u}@dev.local`

      await executeStep({
        name: 'Register player',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u, password: p, email: e },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const user = scenarioDb.prepare('select id from users where username=?').get(u)
      if (user?.id) markVerified(scenarioDb, user.id)

      const rLog = await executeStep({
        name: 'Login player',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: p },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token = rLog.responseData?.token
      const key = `fixed-idem-key-${Date.now()}`

      // Initialize save state
      await executeStep({
        name: 'Initialize player save',
        method: 'PUT',
        path: '/api/save',
        headers: { authorization: `Bearer ${token}` },
        body: { baseRevision: 0, state: createInitialState({ name: u }) },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      const payload1 = {
        gateId: 'beast-01',
        questId: 'beast-01-day-1',
        durationHours: 24,
        timeZone: 'UTC',
      }

      await executeStep({
        name: 'Initial command execution',
        method: 'POST',
        path: '/api/commitments',
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
        body: payload1,
        expectedStatus: 201,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'Replay exact same key and payload',
        method: 'POST',
        path: '/api/commitments',
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
        body: payload1,
        expectedStatus: 201,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'Reject changed payload with same key (409 conflict)',
        method: 'POST',
        path: '/api/commitments',
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
        body: { ...payload1, durationHours: 48 },
        expectedStatus: 409,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'rate-limit') {
      let hit429 = false
      for (let i = 0; i < 25; i++) {
        const res = await executeStep({
          name: `Rate limit burst probe #${i + 1}`,
          method: 'POST',
          path: '/api/auth/login',
          body: { username: 'ratelimit_target', password: 'badpassword' },
          expectedStatus: hit429 ? 429 : (i < 20 ? 401 : 429),
          baseUrl: scenarioBaseUrl,
          steps,
        })
        if (res.status === 429) {
          hit429 = true
          break
        }
      }
    } else if (scenarioId === 'expired-token') {
      const u = `scenario_exp_${Date.now()}`
      const salt = crypto.randomBytes(16).toString('hex')
      const r = scenarioDb.prepare("insert into users(username, salt, hash, created_at, email) values(?, ?, '00', '2026-01-01', ?)")
        .run(u, salt, `${u}@dev.local`)
      const userId = Number(r.lastInsertRowid)

      const rawToken = crypto.randomBytes(32).toString('hex')
      const hash = crypto.createHash('sha256').update(rawToken).digest('hex')
      scenarioDb.prepare("insert into tokens(hash, user_id, created_at, expires_at) values(?, ?, '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:01.000Z')")
        .run(hash, userId)

      await executeStep({
        name: 'Expired token rejected with 401',
        method: 'GET',
        path: '/api/me',
        headers: { authorization: `Bearer ${rawToken}` },
        expectedStatus: 401,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'advisory-anonymous') {
      await executeStep({
        name: 'Anonymous semantic advisory rejected with 401',
        method: 'POST',
        path: '/api/semantic-advisory',
        body: {
          gateId: 'beast-02',
          stageId: 'beast-02-day-4',
          fields: { action: 'I listened carefully before responding to the person.' },
        },
        expectedStatus: 401,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'advisory-daily-cap') {
      const u = `scenario_cap_${Date.now()}`
      await executeStep({
        name: 'Register player',
        method: 'POST',
        path: '/api/auth/register',
        body: { username: u, password: 'password123!', email: `${u}@dev.local` },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const user = scenarioDb.prepare('select id from users where username=?').get(u)
      if (user?.id) markVerified(scenarioDb, user.id)

      const rLog = await executeStep({
        name: 'Login player',
        method: 'POST',
        path: '/api/auth/login',
        body: { username: u, password: 'password123!' },
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
      const token = rLog.responseData?.token

      const today = new Date().toISOString().slice(0, 10)
      scenarioDb.prepare(`
        insert into usage_counters(user_id, action, period, count, updated_at)
        values(?, 'semantic-advisory', ?, 20, ?)
        on conflict(user_id, action, period) do update set count=20
      `).run(user.id, today, new Date().toISOString())

      await executeStep({
        name: 'Advisory cap exceeded returns 429 with Retry-After',
        method: 'POST',
        path: '/api/semantic-advisory',
        headers: { authorization: `Bearer ${token}` },
        body: {
          gateId: 'beast-02',
          stageId: 'beast-02-day-4',
          fields: { action: 'I listened carefully before responding to the person.' },
        },
        expectedStatus: 429,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else if (scenarioId === 'negative-control-failure') {
      await executeStep({
        name: 'Step 1: Preliminary health check (succeeds)',
        method: 'GET',
        path: '/api/health',
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'Step 2: Failing expectation check (fails intentionally)',
        method: 'GET',
        path: '/api/health',
        expectedStatus: 404,
        baseUrl: scenarioBaseUrl,
        steps,
      })

      await executeStep({
        name: 'Step 3: Post-check health verification',
        method: 'GET',
        path: '/api/health',
        expectedStatus: 200,
        baseUrl: scenarioBaseUrl,
        steps,
      })
    } else {
      steps.push({
        name: 'Unknown scenario',
        status: 'FAIL',
        method: 'UNKNOWN',
        path: '/',
        expectedStatus: 200,
        actualStatus: 404,
        errorCode: 'UNKNOWN_SCENARIO',
        requestId: null,
        durationMs: 0,
        details: `Scenario "${scenarioId}" is not registered`,
      })
    }
  } finally {
    if (server) {
      try { server.close() } catch {}
    }
    if (!externalDb) {
      try { scenarioDb.close() } catch {}
    }
  }

  const allPassed = steps.length > 0 && steps.every((s) => s.status === 'PASS')
  return {
    id: scenarioId,
    status: allPassed ? 'PASS' : 'FAIL',
    steps,
    durationMs: Date.now() - startTime,
  }
}
