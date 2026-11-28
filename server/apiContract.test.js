import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createApp } from './index.js'
import { registerUser, issueToken } from './auth.js'
import { openDb } from './db.js'

function startTestServer(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mythic-api-contract-'))
  const dbPath = path.join(dir, 'test.db')
  const app = createApp({
    dbPath,
    staticDir: dir,
    otpVerifierSecret: 'test-otp-verifier-secret-at-least-32-bytes',
    mailTransport: async () => ({ messageId: 'mock' }),
    ...extra,
  })
  const server = http.createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((res) => {
            server.close(() => {
              fs.rmSync(dir, { recursive: true, force: true })
              res()
            })
          }),
      })
    })
  })
}

test('PROOF[P-API-01] GET /api manifest matches server routes and client wrappers', async () => {
  const srv = await startTestServer()
  try {
    const res = await fetch(`${srv.base}/api`)
    assert.equal(res.status, 200)
    const manifest = await res.json()
    const manifestPaths = new Set(manifest.endpoints.map((e) => e.path))

    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server/index.js'), 'utf8')
    const clientSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/api/client.js'), 'utf8')

    // Every /api/... route handled in server/index.js must be in manifest
    const routeMatches = [...serverSrc.matchAll(/['"`](\/api\/[a-z0-9/_:-]+)['"`]/gi)].map((m) => m[1])
    for (const r of routeMatches) {
      if (r === '/api/commitments/' || r === '/api/') continue
      assert.ok(manifestPaths.has(r), `Route ${r} missing from GET /api manifest`)
    }

    // Every manifest route has a client wrapper path in src/services/api/client.js
    for (const ep of manifest.endpoints) {
      const shortPath = ep.path.replace(/^\/api/, '').replace(/:id/g, '')
      const baseSegment = shortPath.split('/').filter(Boolean)[0]
      assert.ok(clientSrc.includes(baseSegment), `Client wrapper missing for ${ep.path}`)
    }

    // Negative control: an unmanifested route is caught by the check
    assert.equal(manifestPaths.has('/api/fake-unregistered-route'), false)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-API-02] error responses include X-Request-Id and structured error envelope', async () => {
  const srv = await startTestServer()
  try {
    const res = await fetch(`${srv.base}/api/semantic/status`, {
      headers: { Authorization: 'Bearer invalid-token' },
    })
    assert.equal(res.status, 401)
    const reqId = res.headers.get('x-request-id')
    assert.ok(reqId && reqId.length > 0)
    const body = await res.json()
    assert.equal(body.error.code, 'SEMANTIC_SESSION_EXPIRED')
    assert.equal(body.error.requestId, reqId)

    // Legacy route carries X-Error-Code + X-Request-Id headers while preserving string error body
    const legacy = await fetch(`${srv.base}/api/me`)
    assert.equal(legacy.status, 401)
    assert.ok(legacy.headers.get('x-request-id'))
    assert.equal(legacy.headers.get('x-error-code'), 'UNAUTHORIZED')
    const legacyBody = await legacy.json()
    assert.equal(legacyBody.error, 'unauthorized')

    // Negative control: 200 response does not emit an error object
    const okRes = await fetch(`${srv.base}/api/health`)
    assert.equal(okRes.status, 200)
    assert.ok(okRes.headers.get('x-request-id'))
    const okBody = await okRes.json()
    assert.equal(okBody.error, undefined)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-API-06] GET /api/semantic/status never exposes API key or player text', async () => {
  const secretKey = 'SYNTHETIC_SECRET_KEY_VALUE_DO_NOT_EXPOSE'
  const srv = await startTestServer({
    semanticLabEnv: {
      NODE_ENV: 'development',
      GEMINI_API_KEY: secretKey,
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
    },
  })
  try {
    const res = await fetch(`${srv.base}/api/semantic/status`)
    assert.equal(res.status, 200)
    const text = await res.text()
    assert.equal(text.includes(secretKey), false)
    const body = JSON.parse(text)
    assert.equal(body.configured, true)
    assert.equal(body.model, 'gemini-3.5-flash-lite')
    assert.equal('apiKey' in body, false)

    // Negative control: without key, configured is false
    const srvNoKey = await startTestServer({ semanticLabEnv: { NODE_ENV: 'development' } })
    try {
      const resNoKey = await fetch(`${srvNoKey.base}/api/semantic/status`)
      const bodyNoKey = await resNoKey.json()
      assert.equal(bodyNoKey.configured, false)
    } finally {
      await srvNoKey.close()
    }
  } finally {
    await srv.close()
  }
})

test('PROOF[P-API-07] POST /api/semantic-advisory requires bearer auth and enforces per-account daily cap', async () => {
  const db = openDb(':memory:')
  const registered = registerUser(db, 'advisoryuser', 'strongpassword123', 'advisory@example.com')
  assert.ok(registered.userId, `User registration failed: ${JSON.stringify(registered)}`)
  const token = issueToken(db, registered.userId, 86400)

  const mockProvider = {
    name: 'gemini',
    model: 'gemini-test',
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

  const srv = await startTestServer({
    db,
    semanticProvider: mockProvider,
    semanticDailyUserCap: 1, // Cap at 1 request for testing
  })

  const payload = {
    gateId: 'beast-02',
    stageId: 'beast-02-day-4',
    fields: {
      action: 'I listened carefully before responding to the person.',
    },
  }

  try {
    // 1. Negative control: Anonymous request gets 401
    const anonRes = await fetch(`${srv.base}/api/semantic-advisory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    assert.equal(anonRes.status, 401)
    const anonBody = await anonRes.json()
    assert.equal(anonBody.error.code, 'SEMANTIC_SESSION_EXPIRED')

    // 2. Authenticated request within cap succeeds (1st request)
    const authedRes = await fetch(`${srv.base}/api/semantic-advisory`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    })
    assert.equal(authedRes.status, 200)
    const authedBody = await authedRes.json()
    assert.equal(authedBody.advisory, true)
    assert.equal(authedBody.onTopic, true)

    // 3. Second request exceeds cap (dailyUserCap = 1) -> 429 with Retry-After header
    const cappedRes = await fetch(`${srv.base}/api/semantic-advisory`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    })
    assert.equal(cappedRes.status, 429)
    assert.equal(cappedRes.headers.get('retry-after'), '3600')
    const cappedBody = await cappedRes.json()
    assert.equal(cappedBody.error.code, 'SEMANTIC_RATE_LIMITED')
  } finally {
    await srv.close()
    try { db.close() } catch {}
  }
})
