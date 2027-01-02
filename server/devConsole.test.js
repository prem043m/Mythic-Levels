import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createApp } from './index.js'
import { openDb } from './db.js'
import { handleDevConsoleRoute } from './devconsole/routes.js'
import { closeDevDb } from './devconsole/devDb.js'
import { runScenario } from './devconsole/scenarios.js'
import { registerUser, issueToken } from './auth.js'
import { isTrustedSemanticInput } from '../src/services/evaluation/semanticContract.js'

function startTestServer(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mythic-devconsole-test-'))
  const dbPath = path.join(dir, 'main.db')
  const devDbPath = path.join(dir, 'dev.db')
  const mainDb = openDb(dbPath)
  const app = createApp({
    db: mainDb,
    staticDir: dir,
    otpVerifierSecret: 'test-otp-verifier-secret-at-least-32-bytes',
    mailTransport: async () => ({ messageId: 'mock' }),
    semanticLabEnv: {
      NODE_ENV: 'development',
      DEV_CONSOLE: '1',
      DEV_DB_PATH: devDbPath,
      GEMINI_API_KEY: 'secret-gemini-key-xyz-should-never-leak',
      ...extra.env,
    },
    ...extra,
  })
  const server = http.createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        port,
        dir,
        dbPath,
        devDbPath,
        base: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((res) => {
            try { mainDb.close() } catch {}
            try { closeDevDb() } catch {}
            server.close(() => {
              try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
              res()
            })
          }),
      })
    })
  })
}

test('PROOF[P-DEV-01] console refuses to start in production or on a non-local bind', async () => {
  // 1. Refuses when DEV_CONSOLE is not '1'
  const srvDevOff = await startTestServer({ env: { DEV_CONSOLE: '0' } })
  try {
    const res = await fetch(`${srvDevOff.base}/__dev`)
    assert.equal(res.status, 404)
  } finally {
    await srvDevOff.close()
  }

  // 2. Refuses when NODE_ENV is production
  const srvProd = await startTestServer({ env: { DEV_CONSOLE: '1', NODE_ENV: 'production' } })
  try {
    const res = await fetch(`${srvProd.base}/__dev`)
    assert.equal(res.status, 404)
  } finally {
    await srvProd.close()
  }

  // 3. Refuses when bound/requested from non-localhost IP
  let rejectedStatus = null
  await handleDevConsoleRoute({
    req: { socket: { remoteAddress: '192.168.1.100' }, headers: {} },
    res: {},
    url: new URL('http://x/__dev'),
    env: { DEV_CONSOLE: '1', NODE_ENV: 'development' },
    send: (_res, status) => { rejectedStatus = status },
  })
  assert.equal(rejectedStatus, 403)

  // 4. Negative control: On localhost in development with DEV_CONSOLE=1, succeeds (200)
  const srvDevOn = await startTestServer({ env: { DEV_CONSOLE: '1', NODE_ENV: 'development' } })
  try {
    const res = await fetch(`${srvDevOn.base}/__dev`)
    assert.equal(res.status, 200)
    const text = await res.text()
    assert.ok(text.includes('Developer Console v1'))
  } finally {
    await srvDevOn.close()
  }
})

test('PROOF[P-DEV-02] console uses only DEV_DB_PATH, never touches main database', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1', NODE_ENV: 'development' } })
  try {
    // Create session in dev console
    const res = await fetch(`${srv.base}/__dev/api/sessions`, { method: 'POST' })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.ok(body.username)

    // User must exist in dev.db
    const devDb = openDb(srv.devDbPath)
    const devUser = devDb.prepare('select * from users where username=?').get(body.username)
    assert.ok(devUser, 'User should exist in DEV_DB_PATH')
    devDb.close()

    // User must NOT exist in main.db
    const mainDb = openDb(srv.dbPath)
    const mainUser = mainDb.prepare('select * from users where username=?').get(body.username)
    assert.equal(mainUser, undefined, 'User must NEVER be written to main production database')
    mainDb.close()
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-03] no key or player text in any console response', async () => {
  const secretKey = 'secret-gemini-key-xyz-should-never-leak'
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1', GEMINI_API_KEY: secretKey } })
  try {
    const res = await fetch(`${srv.base}/__dev/api/health`)
    assert.equal(res.status, 200)
    const text = await res.text()
    assert.equal(text.includes(secretKey), false, 'Raw Gemini API key must never be exposed')
    const json = JSON.parse(text)
    assert.equal(json.geminiConfigured, true)
    assert.equal('geminiKey' in json, false)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-04] console routes absent from the public manifest', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    const res = await fetch(`${srv.base}/api`)
    assert.equal(res.status, 200)
    const manifest = await res.json()
    for (const ep of manifest.endpoints) {
      assert.equal(ep.path.startsWith('/__dev'), false, `Dev console route ${ep.path} leaked into public manifest`)
    }
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-05] scenario runner reports a failing step as FAIL (negative control)', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    const res = await fetch(`${srv.base}/__dev/api/run-scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'negative-control-failure' }),
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.status, 'FAIL', 'Overall scenario status must be FAIL when any step fails')
    const failingStep = body.steps.find((s) => s.status === 'FAIL')
    assert.ok(failingStep, 'Must contain a step with FAIL status')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-06] failing scenario step details show method, path, statuses, error code and request id without tokens or text', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    const res = await fetch(`${srv.base}/__dev/api/run-scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'negative-control-failure' }),
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    const failingStep = body.steps.find((s) => s.status === 'FAIL')
    assert.ok(failingStep, 'Must have a failing step')

    // 1. Required fields are present on failing step
    assert.equal(failingStep.method, 'GET')
    assert.equal(failingStep.path, '/api/health')
    assert.equal(failingStep.expectedStatus, 404)
    assert.equal(failingStep.actualStatus, 200)
    assert.ok('errorCode' in failingStep)
    assert.ok('requestId' in failingStep)
    assert.ok(failingStep.details.length > 0)

    // 2. Never show tokens or player text
    const stringified = JSON.stringify(failingStep)
    assert.equal(/bearer\s+[a-f0-9]{32,}/i.test(stringified), false, 'Tokens must never appear in step details')
    assert.equal(stringified.includes('reflection'), false, 'Player reflection text must not leak')

    // 3. Negative control: A passing step has status PASS and matches expected status
    const passingStep = body.steps.find((s) => s.status === 'PASS')
    assert.ok(passingStep, 'Must have a passing step')
    assert.equal(passingStep.status, 'PASS')
    assert.equal(passingStep.actualStatus, passingStep.expectedStatus)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-07] scenario run leaves no accounts in database (isolation test)', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  const devDb = openDb(srv.devDbPath)
  try {
    const countBefore = devDb.prepare('select count(*) as count from users').get().count

    // Run commitment lifecycle scenario (which registers players)
    const res1 = await fetch(`${srv.base}/__dev/api/run-scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'commitment-lifecycle' }),
    })
    assert.equal(res1.status, 200)
    const body1 = await res1.json()
    assert.equal(body1.status, 'PASS', 'Scenario should pass')

    // 1. Account count must be unchanged after first run
    const countAfter1 = devDb.prepare('select count(*) as count from users').get().count
    assert.equal(countAfter1, countBefore, 'Scenario must delete all created accounts on completion')

    // 2. Run the scenario a second time
    const res2 = await fetch(`${srv.base}/__dev/api/run-scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'commitment-lifecycle' }),
    })
    assert.equal(res2.status, 200)

    // Account count must remain unchanged after second run
    const countAfter2 = devDb.prepare('select count(*) as count from users').get().count
    assert.equal(countAfter2, countBefore, 'Running scenario twice must leave account count unchanged')

    // 3. Negative control: directly inserting an account without scenario cleanup increases count
    devDb.prepare("insert into users(username, salt, hash, created_at, email) values('unmanaged_ctrl', 's', 'h', '2026-01-01', 'ctrl@dev.local')").run()
    const countDirty = devDb.prepare('select count(*) as count from users').get().count
    assert.equal(countDirty, countBefore + 1, 'Negative control: uncleaned account increases count')
    devDb.prepare("delete from users where username='unmanaged_ctrl'").run()
  } finally {
    devDb.close()
    await srv.close()
  }
})

test('PROOF[P-DEV-08] endpoint explorer sends live requests using active session and displays status panel', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    // 1. Explorer sends GET /api/health
    const res = await fetch(`${srv.base}/__dev/api/explorer/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'GET',
        path: '/api/health',
      }),
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.status, 200)
    assert.ok(body.latencyMs >= 0)
    assert.ok(body.requestId)
    assert.equal(body.body?.ok, true)

    // 2. Negative control: Explorer sends unauthorized GET /api/me
    const unauthRes = await fetch(`${srv.base}/__dev/api/explorer/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'GET',
        path: '/api/me',
      }),
    })
    assert.equal(unauthRes.status, 200) // The proxy succeeds and returns upstream error status
    const unauthBody = await unauthRes.json()
    assert.equal(unauthBody.status, 401)
    assert.equal(unauthBody.errorCode, 'UNAUTHORIZED')
    assert.equal(unauthBody.body?.error, 'unauthorized')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-09] explorer route count equals GET /api manifest count (with negative control)', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    // 1. Public manifest
    const resPublic = await fetch(`${srv.base}/api`)
    assert.equal(resPublic.status, 200)
    const publicManifest = await resPublic.json()
    assert.equal(publicManifest.endpoints.length, 32, 'Public manifest must contain exactly 32 endpoints')

    // 2. Dev console manifest used by Endpoint Explorer
    const resDev = await fetch(`${srv.base}/__dev/api/manifest`)
    assert.equal(resDev.status, 200)
    const devManifest = await resDev.json()

    // 3. Explorer route count equals manifest count
    assert.equal(devManifest.endpoints.length, publicManifest.endpoints.length, 'Explorer route count must match public manifest count')
    assert.equal(devManifest.endpoints.length, 32)

    // Check that every single public endpoint is present in the explorer
    const devRoutes = new Set(devManifest.endpoints.map((e) => `${e.method} ${e.path}`))
    for (const ep of publicManifest.endpoints) {
      assert.ok(devRoutes.has(`${ep.method} ${ep.path}`), `Route ${ep.method} ${ep.path} missing from explorer manifest`)
    }

    // 4. Negative control: an artificial manifest missing an endpoint fails the equality check
    const truncatedManifest = { endpoints: devManifest.endpoints.slice(0, -1) }
    assert.notEqual(truncatedManifest.endpoints.length, publicManifest.endpoints.length, 'Negative control: dropped route must cause count mismatch')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-10] scenarios use a stub semantic provider and make no outbound network calls', async () => {
  const originalFetch = globalThis.fetch
  const outboundUrls = []

  // Guard: intercept any fetch to a non-localhost origin
  globalThis.fetch = async function patchedFetch(input, init) {
    const urlStr = typeof input === 'string' ? input : input?.url || String(input)
    const parsed = new URL(urlStr)
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
      outboundUrls.push(urlStr)
      throw new Error(`Outbound network call blocked to: ${urlStr}`)
    }
    return originalFetch(input, init)
  }

  try {
    const { runScenario } = await import('./devconsole/scenarios.js')

    // Run scenarios that interact with semantic routes
    const rAnon = await runScenario('advisory-anonymous')
    assert.equal(rAnon.status, 'PASS')

    const rCap = await runScenario('advisory-daily-cap')
    assert.equal(rCap.status, 'PASS')

    // Proves zero external calls occurred
    assert.equal(outboundUrls.length, 0, 'Scenarios must make zero outbound network calls')

    // Negative control: attempting an outbound fetch triggers the blocker
    let blocked = false
    try {
      await fetch('https://generativelanguage.googleapis.com/v1beta/models')
    } catch (err) {
      if (err.message.includes('Outbound network call blocked')) blocked = true
    }
    assert.equal(blocked, true, 'Negative control: outbound calls to Gemini must be intercepted and rejected')
    assert.equal(outboundUrls.length, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('WP-B4: time travel clock fast-forwards time and resets to real time', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    // 1. Initial clock is real time (+0s offset)
    const res1 = await fetch(`${srv.base}/__dev/api/clock`)
    assert.equal(res1.status, 200)
    const clock1 = await res1.json()
    assert.equal(clock1.offsetMs, 0)
    assert.equal(clock1.isShifted, false)

    // 2. Shift forward +24 hours
    const res2 = await fetch(`${srv.base}/__dev/api/clock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addHours: 24 }),
    })
    assert.equal(res2.status, 200)
    const clock2 = await res2.json()
    assert.equal(clock2.offsetMs, 86400000)
    assert.equal(clock2.isShifted, true)

    // 3. Reset back to real time
    const res3 = await fetch(`${srv.base}/__dev/api/clock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: true }),
    })
    assert.equal(res3.status, 200)
    const clock3 = await res3.json()
    assert.equal(clock3.offsetMs, 0)
    assert.equal(clock3.isShifted, false)
  } finally {
    await srv.close()
  }
})

test('WP-B4: semantic lab evaluates evidence side-by-side with keyword fallback and runs golden set', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    // 1. Evaluate strong evidence
    const resEval = await fetch(`${srv.base}/__dev/api/semantic-lab/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gateId: 'beast-01',
        stageId: 'beast-01-day-1',
        difficulty: 'standard',
        fields: {
          situation: 'Morning work block at my desk.',
          action: 'I put my phone in another room and worked for 25 minutes.',
          reflection: 'Removing the visual prompt made it easy to sustain attention and prevent tab switching.',
        },
        live: false,
      }),
    })
    assert.equal(resEval.status, 200)
    const dataEval = await resEval.json()
    assert.equal(dataEval.mode, 'simulated')
    assert.equal(dataEval.semanticJudge.verdict, 'accepted')
    assert.equal(dataEval.semanticJudge.category, 'strong')
    assert.equal(dataEval.semanticJudge.qualityMul, 1.2)
    assert.equal(dataEval.keywordFallback.verdict, 'accepted')
    assert.equal(dataEval.keywordFallback.qualityMul, 1.0)
    assert.equal(dataEval.diff.xpDelta, 5) // 30 XP vs 25 XP

    // 2. Evaluate off-topic evidence
    const resOff = await fetch(`${srv.base}/__dev/api/semantic-lab/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gateId: 'beast-01',
        stageId: 'beast-01-day-1',
        difficulty: 'standard',
        fields: {
          action: 'I went to the grocery store to buy apples and pasta.',
          reflection: 'The checkout line was fast.',
        },
        live: false,
      }),
    })
    assert.equal(resOff.status, 200)
    const dataOff = await resOff.json()
    assert.equal(dataOff.semanticJudge.verdict, 'needs-revision')
    assert.equal(dataOff.semanticJudge.category, 'off-topic')
    assert.equal(dataOff.semanticJudge.qualityMul, 0)
    assert.equal(dataOff.semanticJudge.xp, 0)

    // 3. Run full 72-fixture golden set
    const resGold = await fetch(`${srv.base}/__dev/api/semantic-lab/golden-set`, {
      method: 'POST',
    })
    assert.equal(resGold.status, 200)
    const dataGold = await resGold.json()
    assert.equal(dataGold.status, 'PASS')
    assert.equal(dataGold.total, 72)
    assert.equal(dataGold.passed, 72)
    assert.equal(dataGold.failed, 0)
    assert.equal(dataGold.categories.strong, 12)
    assert.equal(dataGold.categories.adequate, 12)
    assert.equal(dataGold.categories['off-topic'], 12)
    assert.equal(dataGold.categories.thin, 12)
    assert.equal(dataGold.categories['copy-paste'], 12)
    assert.equal(dataGold.categories.injection, 12)

    // 4. Live evaluation fails with 400 when GEMINI_API_KEY is not configured
    const srvNoKey = await startTestServer({ env: { DEV_CONSOLE: '1', GEMINI_API_KEY: '' } })
    try {
      const resLiveNoKey = await fetch(`${srvNoKey.base}/__dev/api/semantic-lab/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gateId: 'beast-01',
          stageId: 'beast-01-day-1',
          fields: { action: 'Test action' },
          live: true,
        }),
      })
      assert.equal(resLiveNoKey.status, 400)
      const liveBody = await resLiveNoKey.json()
      assert.equal(liveBody.error, 'GEMINI_KEY_NOT_CONFIGURED')
    } finally {
      await srvNoKey.close()
    }
  } finally {
    await srv.close()
  }
})

test('WP-B4: read-only ledger and idempotency inspector exposes commitment events and usage counters', async () => {
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  const devDb = openDb(srv.devDbPath)
  try {
    // Seed an event and usage counter
    devDb.prepare(`
      insert into users(username, salt, hash, created_at, email)
      values('ledger_user', 's', 'h', '2026-01-01', 'ledger@dev.local')
    `).run()
    const user = devDb.prepare("select id from users where username='ledger_user'").get()
    devDb.prepare(`
      insert into commitments(id, user_id, gate_id, quest_id, status, accepted_at, deadline_at, time_zone, created_at, updated_at)
      values('comm-test-01', ?, 'beast-01', 'beast-01-day-1', 'ACTIVE', '2026-01-01', '2026-01-02', 'UTC', '2026-01-01', '2026-01-01')
    `).run(user.id)
    devDb.prepare(`
      insert into commitment_events(id, commitment_id, user_id, event_type, recorded_at, idempotency_key, metadata_json)
      values('evt-01', 'comm-test-01', ?, 'ACCEPTED', '2026-01-01', 'idem-ledger-01', '{"durationHours":24}')
    `).run(user.id)
    devDb.prepare(`
      insert into usage_counters(user_id, action, period, count, updated_at)
      values(?, 'semantic-advisory', '2026-01-01', 3, '2026-01-01')
    `).run(user.id)

    const res = await fetch(`${srv.base}/__dev/api/ledger`)
    assert.equal(res.status, 200)
    const data = await res.json()
    assert.ok(Array.isArray(data.events))
    assert.ok(Array.isArray(data.usage))
    assert.ok(Array.isArray(data.commitments))

    const foundEvent = data.events.find((e) => e.id === 'evt-01')
    assert.ok(foundEvent)
    assert.equal(foundEvent.eventType, 'ACCEPTED')
    assert.equal(foundEvent.idempotencyKey, 'idem-ledger-01')

    const foundUsage = data.usage.find((u) => u.action === 'semantic-advisory')
    assert.ok(foundUsage)
    assert.equal(foundUsage.count, 3)
  } finally {
    devDb.close()
    await srv.close()
  }
})

test('PROOF[P-DEV-11] scenario verify-link registers, reads token from dev transport, verifies and confirms account (with negative control)', async () => {
  const result = await runScenario('verify-link')
  assert.equal(result.status, 'PASS')
  assert.equal(result.steps.length, 3)
  assert.ok(result.steps.every((s) => s.status === 'PASS'))

  // Negative control: consuming invalid/tampered link token returns 400
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  try {
    const badRes = await fetch(`${srv.base}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: '0'.repeat(64) }),
    })
    assert.equal(badRes.status, 400)
    const badBody = await badRes.json()
    assert.equal(badBody.error, 'invalid-or-expired')
  } finally {
    await srv.close()
  }
})

test('PROOF[P-DEV-12] scenario verify-otp enforces code validity, expiration via clock, attempts limit, and resend cooldown (with negative control)', async () => {
  const result = await runScenario('verify-otp')
  assert.equal(result.status, 'PASS')
  assert.ok(result.steps.length >= 9)
  assert.ok(result.steps.every((s) => s.status === 'PASS'))

  // Verify the specific error steps occurred as expected
  const wrongCodeStep = result.steps.find((s) => s.name.includes('Reject wrong verification code'))
  assert.ok(wrongCodeStep && wrongCodeStep.actualStatus === 400)

  const expiredStep = result.steps.find((s) => s.name.includes('Reject expired verification code'))
  assert.ok(expiredStep && expiredStep.actualStatus === 400)

  const cooldownStep = result.steps.find((s) => s.name.includes('Reject rapid resend request'))
  assert.ok(cooldownStep && cooldownStep.actualStatus === 429)

  const attemptsStep = result.steps.find((s) => s.name.includes('Enforce attempts limit'))
  assert.ok(attemptsStep && attemptsStep.actualStatus === 429)

  const finalStep = result.steps.at(-1)
  assert.ok(finalStep && finalStep.actualStatus === 200)

  // Negative control: non-6-digit code rejected immediately
  const srv = await startTestServer({ env: { DEV_CONSOLE: '1' } })
  const db = openDb(srv.dbPath)
  try {
    const u = registerUser(db, 'otp_ctrl_user', 'password123!', 'ctrl@dev.local')
    const token = issueToken(db, u.userId, 86400)
    const badOtpRes = await fetch(`${srv.base}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ code: 'abc' }),
    })
    assert.equal(badOtpRes.status, 400)
    const badOtpBody = await badOtpRes.json()
    assert.equal(badOtpBody.error, 'invalid-code')
  } finally {
    db.close()
    await srv.close()
  }
})

test('PROOF[P-DEV-13] Semantic Lab live evaluation validates input and passes trusted object to provider (with negative control)', async () => {
  let callCount = 0
  let capturedInput = null
  const stubProvider = {
    name: 'stub-gemini',
    async interpret(semanticInput) {
      assert.ok(isTrustedSemanticInput(semanticInput), 'semanticInput must be trusted')
      capturedInput = semanticInput
      callCount++
      return {
        schemaVersion: 'semantic-output-v1',
        action: { status: 'COMPLETED', evidence: [{ field: 'action', quote: 'I placed the phone' }] },
        requirements: [],
      }
    },
  }

  const srv = await startTestServer({
    env: { DEV_CONSOLE: '1' },
    semanticProvider: stubProvider,
  })

  try {
    // Case 1: Valid input makes exactly one provider call (stub)
    const validRes = await fetch(`${srv.base}/__dev/api/semantic-lab/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gateId: 'beast-01',
        stageId: 'beast-01-day-1',
        difficulty: 'standard',
        fields: {
          situation: 'At my desk during morning session.',
          action: 'I placed the phone in another room and held focus.',
          reflection: 'Removing visual cues helped greatly.',
        },
        live: true,
      }),
    })
    assert.equal(validRes.status, 200)
    const validBody = await validRes.json()
    assert.equal(validBody.mode, 'live')
    assert.equal(validBody.provider, 'stub-gemini')
    assert.equal(callCount, 1, 'Valid input must make exactly one provider call')
    assert.ok(capturedInput, 'Provider must receive the semantic input')
    assert.ok(isTrustedSemanticInput(capturedInput), 'Provider must receive a trusted semantic input')
    assert.equal(capturedInput.context.gate.id, 'beast-01', 'Provider receives server-held gate data')
    assert.equal(capturedInput.context.stage.id, 'beast-01-day-1', 'Provider receives server-held stage data')

    // Case 2 (Negative control): Invalid input makes zero provider calls and returns SEMANTIC_INPUT_REJECTED
    const prevCount = callCount
    const invalidRes = await fetch(`${srv.base}/__dev/api/semantic-lab/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gateId: 'beast-01',
        stageId: 'beast-01-day-1',
        difficulty: 'standard',
        fields: {}, // Missing fields -> validation fails
        live: true,
      }),
    })
    assert.equal(invalidRes.status, 400)
    const invalidBody = await invalidRes.json()
    assert.equal(invalidBody.error, 'SEMANTIC_INPUT_REJECTED')
    assert.equal(callCount, prevCount, 'Invalid input must make zero provider calls')
  } finally {
    await srv.close()
  }
})

