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
