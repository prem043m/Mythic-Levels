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
