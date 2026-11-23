import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { createApp } from './index.js'
import { migrateDb, openDb } from './db.js'
import { createVerificationChallenge, consumeVerificationCode, verificationResendAllowed, registerUser, issueToken, userFromAuth } from './auth.js'
import { requireOtpVerifierSecret, resolveSessionTtlSeconds } from './securityConfig.js'
import { GeminiSemanticProviderError } from './geminiSemanticProvider.js'
import { getGateById } from '@/data/catalog'
import { isTrustedSemanticInput } from '@/services/evaluation/semanticContract'
import { createInitialState } from '@/services/progression/engine'

let server, base
const outbox = []
const OTP_TEST_SECRET = 'test-only-otp-verifier-secret-with-32-bytes'
const testApp = (options) => createApp({ otpVerifierSecret: OTP_TEST_SECRET, ...options })
before(async () => {
  const mailer = { outbox, async send(m) { outbox.push(m) } }
  server = http.createServer(testApp({ db: openDb(':memory:'), mailer, appUrl: 'http://app.test', authLimit: 1000 }))
  await new Promise((r) => server.listen(0, r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

const call = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}
const tokenIn = (mail) => /token=([a-f0-9]{64})/.exec(mail.text)[1]
const good = { username: 'Ana', password: 'longenough', email: 'Ana@Example.com' }

const SEMANTIC_GATE_ID = 'beast-02'
const SEMANTIC_STAGE_ID = getGateById(SEMANTIC_GATE_ID).days[3].id
const SEMANTIC_FIELDS = {
  situation: 'A conversation involved a disagreement.',
  action: 'I listened carefully before responding.',
  difficulty: 'I felt an urge to interrupt.',
  outcome: 'I understood the other perspective better.',
  reflection: 'Pausing helped me listen.',
}

function semanticOutput() {
  return {
    schemaVersion: 'semantic-output-v1',
    action: {
      status: 'COMPLETED',
      evidence: [{ field: 'action', quote: SEMANTIC_FIELDS.action }],
    },
    requirements: [],
  }
}

function createMockSemanticProvider(interpret = async (_input, hooks) => {
  hooks.onRequestStart()
  hooks.onResponseReceived()
  return semanticOutput()
}) {
  return {
    name: 'gemini',
    model: 'gemini-test-model',
    interpret,
  }
}

async function startSemanticServer({
  users = [{ name: 'semantic-user' }],
  provider,
  environment = {},
  semanticProviderDeadlineMs,
} = {}) {
  const db = openDb(':memory:')
  const accounts = {}
  for (const spec of users) {
    const user = registerUser(db, spec.name, 'longenough', `${spec.name}@example.com`)
    if (spec.verified !== false) {
      db.prepare('update users set email_verified_at=? where id=?').run(new Date().toISOString(), user.userId)
    }
    accounts[spec.name] = { ...user, token: issueToken(db, user.userId, 120) }
  }
  const defaultAllowlist = users
    .filter((user) => user.allowlisted !== false)
    .map((user) => accounts[user.name].userId)
    .join(',')
  const semanticLabEnv = {
    NODE_ENV: 'development',
    SEMANTIC_LAB_ENABLED: 'true',
    SEMANTIC_LAB_DEVELOPER_USER_IDS: defaultAllowlist,
    ...environment,
  }
  const appOptions = { db, semanticLabEnv, semanticProvider: provider }
  if (semanticProviderDeadlineMs !== undefined) appOptions.semanticProviderDeadlineMs = semanticProviderDeadlineMs
  const isolated = http.createServer(testApp(appOptions))
  await new Promise((resolve) => isolated.listen(0, resolve))
  return {
    db,
    accounts,
    semanticLabEnv,
    server: isolated,
    base: `http://127.0.0.1:${isolated.address().port}`,
    close: () => new Promise((resolve) => isolated.close(resolve)),
  }
}

async function semanticCall(fixture, {
  user,
  method = 'POST',
  body = { gateId: SEMANTIC_GATE_ID, stageId: SEMANTIC_STAGE_ID, fields: SEMANTIC_FIELDS },
  rawBody,
  contentType = 'application/json',
} = {}) {
  const headers = {}
  if (contentType) headers['content-type'] = contentType
  if (user?.token) headers.authorization = `Bearer ${user.token}`
  const options = { method, headers }
  if (rawBody !== undefined) options.body = rawBody
  else if (method !== 'GET') options.body = JSON.stringify(body)
  const response = await fetch(`${fixture.base}/api/semantic-analysis`, options)
  const text = await response.text()
  let parsed = null
  try { parsed = JSON.parse(text) } catch { /* preserve non-JSON test responses as text */ }
  return { status: response.status, text, body: parsed }
}

const COMMITMENT_GATE_ID = 'beast-01'
const COMMITMENT_STAGE_ID = getGateById(COMMITMENT_GATE_ID).days[0].id
const COMMITMENT_BASE_TIME = '2026-11-18T10:00:00.000Z'
let nextCommitmentAccount = 1

function addCommitmentAccount(db, { name, verified = true, save = true }) {
  const username = `${name}-${nextCommitmentAccount++}`
  const user = registerUser(db, username, 'longenough', `${username}@example.com`)
  if (verified) {
    db.prepare('update users set email_verified_at=? where id=?').run(COMMITMENT_BASE_TIME, user.userId)
  }
  const state = createInitialState({ name: username })
  if (save) {
    db.prepare('insert into saves(user_id,state,updated_at,revision,device_id) values(?,?,?,?,?)')
      .run(user.userId, JSON.stringify(state), COMMITMENT_BASE_TIME, 1, 'commitment-http-test')
  }
  return {
    ...user,
    state,
    token: issueToken(db, user.userId, 120),
  }
}

async function startCommitmentHttpServer(db, {
  clock = () => new Date(COMMITMENT_BASE_TIME),
  rateLimits,
} = {}) {
  const options = { db, commitmentClock: clock }
  if (rateLimits) options.commitmentRateLimits = rateLimits
  const server = http.createServer(testApp(options))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    server,
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

async function startCommitmentServer({
  users = [
    { name: 'commitment-owner' },
    { name: 'commitment-other' },
    { name: 'commitment-unverified', verified: false },
  ],
  clock = () => new Date(COMMITMENT_BASE_TIME),
  rateLimits,
} = {}) {
  const db = openDb(':memory:')
  const accounts = Object.fromEntries(users.map((spec) => [
    spec.name,
    addCommitmentAccount(db, spec),
  ]))
  const httpFixture = await startCommitmentHttpServer(db, { clock, rateLimits })
  return {
    db,
    accounts,
    ...httpFixture,
    close: async () => {
      await httpFixture.close()
      db.close()
    },
  }
}

async function commitmentCall(base, {
  method = 'GET',
  path: requestPath = '/api/commitments',
  user,
  token = user?.token,
  body,
  rawBody,
  contentType = 'application/json',
  idempotencyKey,
  headers: extraHeaders = {},
} = {}) {
  const headers = { ...extraHeaders }
  if (token) headers.authorization = `Bearer ${token}`
  if (contentType) headers['content-type'] = contentType
  if (idempotencyKey !== undefined) headers['idempotency-key'] = idempotencyKey
  const options = { method, headers }
  if (rawBody !== undefined) options.body = rawBody
  else if (body !== undefined) options.body = JSON.stringify(body)
  const response = await fetch(`${base}${requestPath}`, options)
  const text = await response.text()
  let parsed = null
  try { parsed = JSON.parse(text) } catch { /* preserve non-JSON responses for assertions */ }
  return { status: response.status, headers: response.headers, text, body: parsed }
}

function commitmentAcceptBody(overrides = {}) {
  return {
    gateId: COMMITMENT_GATE_ID,
    questId: COMMITMENT_STAGE_ID,
    durationHours: 24,
    timeZone: 'UTC',
    ...overrides,
  }
}

test('gitignore protects environment secrets, local data, and generated files while preserving the example', async () => {
  const contents = await readFile(new URL('../.gitignore', import.meta.url), 'utf8')
  const rules = contents.split(/\r?\n/).map((rule) => rule.trim())

  assert.ok(rules.includes('.env'))
  assert.ok(rules.includes('.env.*'))
  assert.ok(rules.indexOf('!.env.example') > rules.indexOf('.env.*'))
  assert.ok(rules.includes('server/data/'))
  assert.ok(rules.includes('node_modules'))
  assert.ok(rules.includes('dist'))
})

test('root and API base expose public API discovery instead of the frontend', async () => {
  for (const path of ['/', '/api']) {
    const r = await call('GET', path)
    assert.equal(r.status, 200)
    assert.equal(r.body.service, 'MYTHIC LEVELS API')
    assert.equal(r.body.apiBase, '/api')
    assert.ok(r.body.endpoints.some((endpoint) => endpoint.method === 'GET' && endpoint.path === '/api/health' && endpoint.access === 'public'))
    assert.ok(r.body.endpoints.some((endpoint) => endpoint.method === 'POST' && endpoint.path === '/api/auth/register' && endpoint.access === 'public'))
  }
  assert.deepEqual((await call('GET', '/api/health')).body, { ok: true })
})

test('malformed JSON and non-object request bodies return safe HTTP 400 responses', async () => {
  const callRaw = async (raw) => {
    const response = await fetch(`${base}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw,
    })
    return { status: response.status, body: await response.json() }
  }

  for (const raw of ['{', 'null', '[]', '"text"', '1', 'true', 'false']) {
    const response = await callRaw(raw)
    assert.equal(response.status, 400, raw)
    assert.ok(['bad-json', 'invalid-request-body'].includes(response.body.error), raw)
    assert.equal(Object.prototype.hasOwnProperty.call(response.body, 'stack'), false)
  }

  assert.equal((await call('POST', '/api/auth/forgot', { email: 'absent@example.com' })).status, 200)
})

test('unexpected internal errors return sanitized HTTP 500 responses', async () => {
  const isolated = http.createServer(testApp({
    db: { prepare() { throw new Error('private database detail') } },
  }))
  await new Promise((resolve) => isolated.listen(0, resolve))

  try {
    const response = await fetch(`http://127.0.0.1:${isolated.address().port}/api/me`, {
      headers: { authorization: `Bearer ${'a'.repeat(64)}` },
    })
    const text = await response.text()
    assert.equal(response.status, 500)
    assert.equal(text, '{"error":"server-error"}')
    assert.doesNotMatch(text, /private database detail|stack|Error/)
  } finally {
    await new Promise((resolve) => isolated.close(resolve))
  }
})

test('OTP verification enforces expiry, attempts, cooldown, and single use', () => {
  const db = openDb(':memory:')
  const created = db.prepare('insert into users(username,salt,hash,created_at,email) values(?,?,?,?,?)').run('otp-user', 'salt', 'hash', new Date().toISOString(), 'otp@example.com')
  const userId = Number(created.lastInsertRowid)
  const challenge = createVerificationChallenge(db, userId, undefined, OTP_TEST_SECRET)
  assert.equal(challenge.otp.length, 6)
  assert.equal(verificationResendAllowed(db, userId), false)
  const replacement = createVerificationChallenge(db, userId, undefined, OTP_TEST_SECRET)
  assert.equal(consumeVerificationCode(db, userId, challenge.otp, OTP_TEST_SECRET).error, 'invalid-code')
  assert.equal(consumeVerificationCode(db, userId, replacement.otp, OTP_TEST_SECRET).ok, true)
  createVerificationChallenge(db, userId, undefined, OTP_TEST_SECRET)
  assert.equal(consumeVerificationCode(db, userId, '000000', OTP_TEST_SECRET).error, 'invalid-code')
  assert.equal(consumeVerificationCode(db, userId, '111111', OTP_TEST_SECRET).error, 'invalid-code')
  assert.equal(consumeVerificationCode(db, userId, '222222', OTP_TEST_SECRET).error, 'invalid-code')
  assert.equal(consumeVerificationCode(db, userId, '333333', OTP_TEST_SECRET).error, 'invalid-code')
  assert.equal(consumeVerificationCode(db, userId, '444444', OTP_TEST_SECRET).error, 'too-many-attempts')
  assert.equal(consumeVerificationCode(db, userId, challenge.otp, OTP_TEST_SECRET).error, 'too-many-attempts')
  const expired = createVerificationChallenge(db, userId, -1, OTP_TEST_SECRET)
  assert.equal(consumeVerificationCode(db, userId, expired.otp, OTP_TEST_SECRET).error, 'invalid-or-expired')
  const second = db.prepare('insert into users(username,salt,hash,created_at,email) values(?,?,?,?,?)').run('otp-user-2', 'salt', 'hash', new Date().toISOString(), 'otp2@example.com')
  const secondId = Number(second.lastInsertRowid)
  const valid = createVerificationChallenge(db, secondId, undefined, OTP_TEST_SECRET)
  assert.deepEqual(consumeVerificationCode(db, secondId, valid.otp, OTP_TEST_SECRET), { ok: true, userId: secondId })
  assert.equal(consumeVerificationCode(db, secondId, valid.otp, OTP_TEST_SECRET).error, 'invalid-or-expired')
})

test('OTP codes are stored as user-bound HMAC verifiers and configuration fails closed', () => {
  const db = openDb(':memory:')
  const created = db.prepare('insert into users(username,salt,hash,created_at,email) values(?,?,?,?,?)').run('hmac-user', 'salt', 'hash', new Date().toISOString(), 'hmac@example.com')
  const userId = Number(created.lastInsertRowid)
  const challenge = createVerificationChallenge(db, userId, undefined, OTP_TEST_SECRET)
  const row = db.prepare('select hash, verifier_version from verification_codes where user_id=?').get(userId)
  const expected = createHmac('sha256', OTP_TEST_SECRET)
    .update(`mythic-levels:email-verification-otp:v1:${userId}:${challenge.otp}`)
    .digest('hex')

  assert.equal(row.hash, expected)
  assert.notEqual(row.hash, createHash('sha256').update(challenge.otp).digest('hex'))
  assert.notEqual(row.hash, createHmac('sha256', OTP_TEST_SECRET)
    .update(`mythic-levels:email-verification-otp:v1:${userId + 1}:${challenge.otp}`)
    .digest('hex'))
  assert.equal(row.verifier_version, 1)
  assert.equal(consumeVerificationCode(db, userId, challenge.otp, 'wrong-key-that-is-at-least-32-bytes').error, 'invalid-code')
  assert.equal(db.prepare('select attempts from verification_codes where user_id=?').get(userId).attempts, 1)
  assert.deepEqual(consumeVerificationCode(db, userId, challenge.otp, OTP_TEST_SECRET), { ok: true, userId })

  assert.equal(resolveSessionTtlSeconds('2592000'), 30 * 24 * 60 * 60)
  assert.throws(() => resolveSessionTtlSeconds('0'), /SESSION_TTL_SECONDS/)
  assert.throws(() => requireOtpVerifierSecret(null), /OTP_VERIFIER_SECRET/)
  assert.throws(() => requireOtpVerifierSecret('too-short'), /OTP_VERIFIER_SECRET/)
  assert.throws(() => createApp({ db: openDb(':memory:'), otpVerifierSecret: null }), /OTP_VERIFIER_SECRET/)
})

test('database migration backfills session expiry and invalidates outstanding legacy OTP verifiers', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    create table tokens(hash text primary key, user_id integer not null, created_at text not null);
    create table verification_codes(user_id integer primary key, hash text not null, expires_at text not null, attempts integer not null default 0, sent_at text not null);
    create table email_tokens(hash text primary key, user_id integer not null, purpose text not null, expires_at text not null);
  `)
  const nowMs = Date.now()
  const activeCreatedAt = new Date(nowMs - 60_000).toISOString()
  const expiredCreatedAt = new Date(nowMs - 2 * 60 * 60_000).toISOString()
  db.prepare('insert into tokens(hash,user_id,created_at) values(?,?,?)').run('a'.repeat(64), 1, activeCreatedAt)
  db.prepare('insert into tokens(hash,user_id,created_at) values(?,?,?)').run('b'.repeat(64), 2, expiredCreatedAt)
  db.prepare('insert into tokens(hash,user_id,created_at) values(?,?,?)').run('c'.repeat(64), 3, 'not-a-date')
  db.prepare('insert into verification_codes(user_id,hash,expires_at,attempts,sent_at) values(?,?,?,?,?)')
    .run(1, 'd'.repeat(64), new Date(nowMs + 600_000).toISOString(), 0, new Date(nowMs).toISOString())
  db.prepare('insert into email_tokens(hash,user_id,purpose,expires_at) values(?,?,?,?)')
    .run('e'.repeat(64), 1, 'verify', new Date(nowMs + 30 * 60_000).toISOString())

  migrateDb(db, 3600)

  const active = db.prepare('select expires_at from tokens where hash=?').get('a'.repeat(64))
  const expired = db.prepare('select expires_at from tokens where hash=?').get('b'.repeat(64))
  assert.equal(Date.parse(active.expires_at), Date.parse(activeCreatedAt) + 3600_000)
  assert.ok(Date.parse(expired.expires_at) <= nowMs)
  assert.equal(db.prepare('select hash from tokens where hash=?').get('c'.repeat(64)), undefined)
  assert.equal(db.prepare('select count(*) as count from verification_codes').get().count, 0)
  assert.equal(db.prepare('select count(*) as count from email_tokens').get().count, 1)
})

test('session tokens are accepted before expiry and rejected at the expiry boundary', () => {
  const db = openDb(':memory:')
  const user = registerUser(db, 'session-user', 'longenough', 'session@example.com')
  const token = issueToken(db, user.userId, 60)
  const expiresAt = Date.parse(db.prepare('select expires_at from tokens where user_id=?').get(user.userId).expires_at)

  assert.equal(userFromAuth(db, `Bearer ${token}`, expiresAt - 1).userId, user.userId)
  assert.equal(userFromAuth(db, `Bearer ${token}`, expiresAt), null)
  assert.equal(db.prepare('select count(*) as count from tokens where user_id=?').get(user.userId).count, 0)
})

test('protected API routes reject expired bearer sessions', async () => {
  const db = openDb(':memory:')
  const user = registerUser(db, 'expired-user', 'longenough', 'expired@example.com')
  const token = issueToken(db, user.userId, 60)
  db.prepare('update tokens set expires_at=? where user_id=?')
    .run(new Date(Date.now() - 1).toISOString(), user.userId)
  const isolated = http.createServer(testApp({ db }))
  await new Promise((resolve) => isolated.listen(0, resolve))

  try {
    const response = await fetch(`http://127.0.0.1:${isolated.address().port}/api/me`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(response.status, 401)
  } finally {
    await new Promise((resolve) => isolated.close(resolve))
  }
})

test('email verification API accepts the emailed OTP through the configured keyed verifier', async () => {
  const messages = []
  const isolated = http.createServer(testApp({
    db: openDb(':memory:'),
    mailer: { async send(message) { messages.push(message) } },
    appUrl: 'http://app.test',
  }))
  await new Promise((resolve) => isolated.listen(0, resolve))
  const origin = `http://127.0.0.1:${isolated.address().port}`

  try {
    const registration = await fetch(`${origin}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'otp-route', password: 'longenough', email: 'otp-route@example.com' }),
    })
    const session = await registration.json()
    assert.equal(registration.status, 200)
    const code = /verification code is: (\d{6})/.exec(messages[0].text)?.[1]
    assert.ok(code)

    const verified = await fetch(`${origin}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ code }),
    })
    assert.equal(verified.status, 200)
    assert.equal((await verified.json()).verified, true)
  } finally {
    await new Promise((resolve) => isolated.close(resolve))
  }
})

test('registration validation and duplicates', async () => {
  assert.equal((await call('POST', '/api/auth/register', { ...good, username: 'ab' })).status, 400)
  assert.equal((await call('POST', '/api/auth/register', { ...good, email: 'nope' })).body.error, 'bad-email')
  assert.equal((await call('POST', '/api/auth/register', { ...good, password: 'short' })).body.error, 'weak-password')
  assert.equal((await call('POST', '/api/auth/register', good)).status, 200)
  assert.equal((await call('POST', '/api/auth/register', good)).status, 409)
  assert.equal((await call('POST', '/api/auth/register', { ...good, username: 'other' })).body.error, 'email-taken')
})

test('registration and resend propagate email delivery failures safely', async () => {
  const failing = { async send() { throw new Error('provider unavailable') } }
  const isolated = http.createServer(testApp({ db: openDb(':memory:'), emailProvider: failing, appUrl: 'https://app.test', authLimit: 1000 }))
  await new Promise((r) => isolated.listen(0, r))
  const origin = `http://127.0.0.1:${isolated.address().port}`
  const isolatedCall = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const created = await isolatedCall('POST', '/api/auth/register', { username: 'Failing', password: 'longenough', email: 'failing@example.com' })
  assert.equal(created.status, 503)
  assert.equal(created.body.error, 'email-delivery-failed')
  const login = await isolatedCall('POST', '/api/auth/login', { username: 'failing', password: 'longenough' })
  assert.equal((await isolatedCall('POST', '/api/auth/resend', {}, login.body.token)).status, 503)
  await new Promise((resolve) => isolated.close(resolve))
})

test('a failed registration delivery leaves the account recoverable for resend', async () => {
  let fail = true
  const messages = []
  const provider = {
    kind: 'mock',
    async send(message) {
      if (fail) throw new Error('temporary provider failure')
      messages.push(message)
      return { provider: 'mock', status: 'accepted', messageId: `mock-${messages.length}` }
    },
  }
  const isolated = http.createServer(testApp({ db: openDb(':memory:'), emailProvider: provider, appUrl: 'https://app.test', authLimit: 1000 }))
  await new Promise((r) => isolated.listen(0, r))
  const origin = `http://127.0.0.1:${isolated.address().port}`
  const isolatedCall = async (method, path, body, token) => {
    const headers = { 'content-type': 'application/json' }
    if (token) headers.authorization = ['Bearer', token].join(' ')
    const res = await fetch(origin + path, { method, headers, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const registration = await isolatedCall('POST', '/api/auth/register', { username: 'Recoverable', password: 'longenough', email: 'recoverable@example.com' })
  assert.equal(registration.status, 503)
  assert.equal((await isolatedCall('POST', '/api/auth/register', { username: 'Recoverable', password: 'longenough', email: 'recoverable@example.com' })).status, 409)

  const login = await isolatedCall('POST', '/api/auth/login', { username: 'recoverable', password: 'longenough' })
  assert.equal(login.status, 200)
  fail = false
  const resend = await isolatedCall('POST', '/api/auth/resend', {}, login.body.token)
  assert.equal(resend.status, 200)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].to, 'recoverable@example.com')
  await new Promise((resolve) => isolated.close(resolve))
})

test('email verification gates the coach; save roundtrip works', async () => {
  const mail = outbox.find((m) => m.to === 'ana@example.com' && /Confirm/.test(m.subject))
  assert.ok(mail && mail.html.includes('http://app.test/#/verify?token='))
  const login = await call('POST', '/api/auth/login', { username: 'ANA@example.com', password: 'longenough' }) // by email
  assert.equal(login.status, 200)
  assert.equal(login.body.verified, false)
  const { token } = login.body

  assert.equal((await call('GET', '/api/save')).status, 401)
  assert.equal((await call('PUT', '/api/save', { state: { nope: true } }, token)).status, 400)
  const first = await call('PUT', '/api/save', { state: createInitialState({ name: 'Ana' }), baseRevision: 0, deviceId: 'phone' }, token)
  assert.equal(first.status, 200)
  assert.equal(first.body.revision, 1)
  assert.equal((await call('GET', '/api/save', null, token)).body.state.player.name, 'Ana')

  const q = { question: 'How do I stop being distracted and keep my attention?' }
  assert.equal((await call('POST', '/api/coach', q, token)).body.error, 'email-not-verified')
  assert.equal((await call('POST', '/api/auth/verify', { token: 'f'.repeat(64) })).status, 400)
  assert.equal((await call('POST', '/api/auth/resend', {}, token)).status, 429)
  assert.equal((await call('POST', '/api/auth/verify', { token: 'f'.repeat(64) }, token)).status, 400)
  assert.equal((await call('POST', '/api/auth/verify', { token: tokenIn(mail) }, token)).status, 200)
  assert.equal((await call('POST', '/api/auth/verify', { token: tokenIn(mail) }, token)).status, 400) // single use
  assert.equal((await call('GET', '/api/me', null, token)).body.verified, true)
  const coach = await call('POST', '/api/coach', q, token)
  assert.equal(coach.status, 200)
  assert.ok(coach.body.sources.length > 0)
})

test('password reset: no enumeration, single use, signs out everywhere, notifies', async () => {
  const before = outbox.length
  assert.equal((await call('POST', '/api/auth/forgot', { email: 'ghost@example.com' })).status, 200)
  assert.equal(outbox.length, before) // nothing sent for unknown address
  const oldSession = (await call('POST', '/api/auth/login', { username: 'ana', password: 'longenough' })).body.token

  assert.equal((await call('POST', '/api/auth/forgot', { email: 'ana@example.com' })).status, 200)
  const reset = outbox.at(-1)
  assert.match(reset.subject, /Reset/)
  const token = tokenIn(reset)
  assert.equal((await call('POST', '/api/auth/reset', { token, password: 'short' })).body.error, 'weak-password')
  assert.equal((await call('POST', '/api/auth/reset', { token, password: 'brandnewpass' })).status, 200)
  assert.equal((await call('POST', '/api/auth/reset', { token, password: 'anotherpass1' })).status, 400) // single use
  assert.match(outbox.at(-1).subject, /changed/)

  assert.equal((await call('GET', '/api/me', null, oldSession)).status, 401)
  assert.equal((await call('POST', '/api/auth/login', { username: 'ana', password: 'longenough' })).status, 401)
  const again = await call('POST', '/api/auth/login', { username: 'ana', password: 'brandnewpass' })
  assert.equal(again.status, 200)
  await call('POST', '/api/auth/logout', {}, again.body.token)
  assert.equal((await call('GET', '/api/me', null, again.body.token)).status, 401)
})

test('changing email requires re-verification', async () => {
  const { token } = (await call('POST', '/api/auth/login', { username: 'ana', password: 'brandnewpass' })).body
  assert.equal((await call('POST', '/api/auth/email', { email: 'new@example.com' }, token)).body.verified, false)
  assert.equal((await call('GET', '/api/me', null, token)).body.verified, false)
  assert.equal(outbox.at(-1).to, 'new@example.com')
})

test('sync never silently overwrites a newer save (optimistic concurrency)', async () => {
  const { token } = (await call('POST', '/api/auth/login', { username: 'ana', password: 'brandnewpass' })).body
  const mk = (name) => createInitialState({ name })
  const cur = (await call('GET', '/api/save', null, token)).body.revision // revision seen by both devices
  const a = await call('PUT', '/api/save', { state: mk('FromPhone'), baseRevision: cur, deviceId: 'phone' }, token)
  assert.equal(a.status, 200)
  const stale = await call('PUT', '/api/save', { state: mk('FromLaptop'), baseRevision: cur, deviceId: 'laptop' }, token) // laptop never saw the phone's save
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error, 'conflict')
  assert.equal(stale.body.serverRevision, a.body.revision)
  assert.equal(stale.body.deviceId, 'phone')
  assert.equal((await call('GET', '/api/save', null, token)).body.state.player.name, 'FromPhone') // nothing was overwritten
  assert.equal((await call('PUT', '/api/save', { state: mk('x') }, token)).body.error, 'base-revision-required')
  const forced = await call('PUT', '/api/save', { state: mk('FromLaptop'), force: true, deviceId: 'laptop' }, token) // explicit user decision
  assert.equal(forced.status, 200)
  assert.equal(forced.body.revision, a.body.revision + 1)
})

test('save validation rejects malformed version-1 states without changing the stored save or revision', async () => {
  const db = openDb(':memory:')
  const isolated = http.createServer(testApp({
    db,
    mailer: { async send() { return { provider: 'test', status: 'accepted' } } },
    appUrl: 'http://app.test',
    authLimit: 1000,
  }))
  await new Promise((resolve) => isolated.listen(0, resolve))
  const origin = `http://127.0.0.1:${isolated.address().port}`
  const isolatedCall = async (method, path, body, token) => {
    const res = await fetch(origin + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }

  try {
    const registration = await isolatedCall('POST', '/api/auth/register', {
      username: 'SaveCheck',
      password: 'longenough',
      email: 'savecheck@example.com',
    })
    assert.equal(registration.status, 200)
    const token = registration.body.token
    const baseline = createInitialState({ name: 'SaveCheck' })
    const seeded = await isolatedCall('PUT', '/api/save', { state: baseline, baseRevision: 0 }, token)
    assert.equal(seeded.status, 200)
    assert.equal(seeded.body.revision, 1)
    const userId = db.prepare('select id from users where username=?').get('savecheck').id
    const readStoredRow = () => db.prepare('select state, updated_at, revision, device_id from saves where user_id=?').get(userId)
    const originalRow = readStoredRow()
    const clone = () => structuredClone(baseline)
    const malformed = [
      ['null root', null],
      ['string progress', (() => { const state = clone(); state.progress = 'invalid'; return state })()],
      ['string settings', (() => { const state = clone(); state.settings = 'invalid'; return state })()],
      ['negative XP', (() => { const state = clone(); state.player.xp = -1; return state })()],
      ['NaN serialized as null', (() => { const state = clone(); state.player.xp = Number.NaN; return state })()],
      ['string XP', (() => { const state = clone(); state.player.xp = '10'; return state })()],
      ['unknown Gate ID', (() => {
        const state = clone()
        state.progress.gates['unknown-01'] = { ...state.progress.gates['beast-01'], gateId: 'unknown-01' }
        return state
      })()],
      ['invalid stage reference', (() => {
        const state = clone()
        state.progress.gates['beast-01'].days[99] = { completedAt: new Date().toISOString(), completedDate: '2026-03-01' }
        return state
      })()],
      ['malformed nested stage record', (() => {
        const state = clone()
        state.progress.gates['beast-01'].days[1] = { completedAt: 123, completedDate: '2026-03-01' }
        return state
      })()],
    ]

    for (const [label, state] of malformed) {
      const response = await isolatedCall('PUT', '/api/save', { state, baseRevision: 1, deviceId: label }, token)
      assert.equal(response.status, 400, label)
      assert.deepEqual(readStoredRow(), originalRow, `${label} changed stored data or revision`)
    }

    const valid = await isolatedCall('PUT', '/api/save', { state: baseline, baseRevision: 1 }, token)
    assert.equal(valid.status, 200)
    assert.equal(valid.body.revision, 2)
    assert.equal(readStoredRow().revision, 2)
  } finally {
    await new Promise((resolve) => isolated.close(resolve))
  }
})

test('semantic analysis enforces environment, authentication, verification, and developer allowlist gates', async () => {
  let providerCalls = 0
  const provider = createMockSemanticProvider(async (_input, hooks) => {
    providerCalls += 1
    hooks.onRequestStart()
    hooks.onResponseReceived()
    return semanticOutput()
  })
  const fixture = await startSemanticServer({
    users: [
      { name: 'semantic-allowed' },
      { name: 'semantic-unverified', verified: false },
      { name: 'semantic-other', allowlisted: false },
    ],
    provider,
  })

  try {
    const invalidBody = { extra: 'not-allowed' }
    assert.equal((await semanticCall(fixture, { body: invalidBody })).status, 401)
    assert.equal((await semanticCall(fixture, { user: fixture.accounts['semantic-unverified'], body: invalidBody })).status, 403)
    assert.equal((await semanticCall(fixture, { user: fixture.accounts['semantic-other'], body: invalidBody })).status, 403)
    assert.equal((await semanticCall(fixture, { user: fixture.accounts['semantic-allowed'], method: 'GET' })).status, 405)
    assert.equal((await semanticCall(fixture, { user: fixture.accounts['semantic-allowed'], contentType: 'text/plain' })).status, 415)
    assert.equal(providerCalls, 0)
  } finally {
    await fixture.close()
  }

  const production = await startSemanticServer({ environment: { NODE_ENV: 'production' }, provider })
  try {
    assert.equal((await semanticCall(production)).status, 404)
    assert.equal(providerCalls, 0)
  } finally {
    await production.close()
  }

  const disabled = await startSemanticServer({ environment: { SEMANTIC_LAB_ENABLED: 'false' }, provider })
  try {
    assert.equal((await semanticCall(disabled)).status, 503)
    assert.equal(providerCalls, 0)
  } finally {
    await disabled.close()
  }

  const invalidAllowlist = await startSemanticServer({
    environment: { SEMANTIC_LAB_DEVELOPER_USER_IDS: '1,invalid' },
    provider,
  })
  try {
    assert.equal((await semanticCall(invalidAllowlist)).status, 503)
    assert.equal(providerCalls, 0)
  } finally {
    await invalidAllowlist.close()
  }
})

test('semantic analysis rejects unknown body fields, invalid evidence, and non-canonical Gate/stage IDs', async () => {
  let providerCalls = 0
  const fixture = await startSemanticServer({
    provider: createMockSemanticProvider(async () => {
      providerCalls += 1
      return semanticOutput()
    }),
  })
  const user = fixture.accounts['semantic-user']
  const invalidBodies = [
    { ...{ gateId: SEMANTIC_GATE_ID, stageId: SEMANTIC_STAGE_ID, fields: SEMANTIC_FIELDS }, developerId: user.userId },
    { gateId: 'troll-of-deafened-ears', stageId: SEMANTIC_STAGE_ID, fields: SEMANTIC_FIELDS },
    { gateId: SEMANTIC_GATE_ID, stageId: 'day-4', fields: SEMANTIC_FIELDS },
    { gateId: SEMANTIC_GATE_ID, stageId: SEMANTIC_STAGE_ID, fields: { ...SEMANTIC_FIELDS, task: 'untrusted context' } },
    { gateId: SEMANTIC_GATE_ID, stageId: SEMANTIC_STAGE_ID, fields: { action: '   ' } },
  ]

  try {
    for (const body of invalidBodies) {
      const response = await semanticCall(fixture, { user, body })
      assert.equal(response.status, 400)
      assert.deepEqual(response.body, { error: 'invalid-request' })
    }
    assert.equal(providerCalls, 0)
  } finally {
    await fixture.close()
  }
})

test('semantic analysis enforces its streamed request-size limit before provider invocation', async () => {
  let providerCalls = 0
  const fixture = await startSemanticServer({
    provider: createMockSemanticProvider(async () => {
      providerCalls += 1
      return semanticOutput()
    }),
  })

  try {
    const response = await semanticCall(fixture, {
      user: fixture.accounts['semantic-user'],
      rawBody: 'x'.repeat(16 * 1024 + 1),
    })
    assert.equal(response.status, 413)
    assert.deepEqual(response.body, { error: 'too-large' })
    assert.equal(providerCalls, 0)
  } finally {
    await fixture.close()
  }
})

test('semantic analysis returns only normalized advisory facts and does not mutate saved progression', async () => {
  let rawOutput = semanticOutput()
  let providerInput
  const fixture = await startSemanticServer({
    provider: createMockSemanticProvider(async (input, hooks) => {
      providerInput = input
      hooks.onRequestStart()
      hooks.onResponseReceived()
      return rawOutput
    }),
  })
  const user = fixture.accounts['semantic-user']
  const savedState = JSON.stringify({ player: { xp: 17, attributes: { communication: 2 } }, marker: 'unchanged' })
  fixture.db.prepare('insert into saves(user_id,state,updated_at,revision,device_id) values(?,?,?,?,?)')
    .run(user.userId, savedState, new Date().toISOString(), 7, 'semantic-test')
  const readSave = () => fixture.db.prepare(
    'select state, updated_at, revision, device_id from saves where user_id=?',
  ).get(user.userId)
  const before = readSave()

  try {
    const response = await semanticCall(fixture, { user })
    assert.equal(response.status, 200)
    assert.equal(isTrustedSemanticInput(providerInput), true)
    assert.equal(response.body.requestAccepted, true)
    assert.deepEqual(response.body.diagnostics, {
      provider: 'gemini',
      model: 'gemini-test-model',
      providerInvocationStarted: true,
      providerResponseReceived: true,
      latencyMs: response.body.diagnostics.latencyMs,
    })
    assert.equal(response.body.validation.valid, true)
    assert.equal(response.body.result.action.status, 'COMPLETED')
    assert.deepEqual(Object.keys(response.body.result).sort(), ['action', 'requirements', 'schemaVersion'])
    assert.equal(response.body.advisory, true)
    assert.equal(response.body.progressionModified, false)
    assert.deepEqual(readSave(), before)

    rawOutput = {
      ...semanticOutput(),
      xp: 9999,
      mp: 9999,
      sp: 9999,
      attributes: { communication: 9999 },
      mastery: 100,
      gateCompleted: true,
    }
    const malicious = await semanticCall(fixture, { user })
    assert.equal(malicious.status, 502)
    assert.equal(malicious.body.error, 'invalid-provider-output')
    assert.equal(malicious.body.validation.valid, false)
    assert.deepEqual(readSave(), before)
  } finally {
    await fixture.close()
  }
})

test('semantic analysis rate limits per user and per IP', async () => {
  const provider = createMockSemanticProvider()
  const userFixture = await startSemanticServer({ provider })
  try {
    const statuses = []
    for (let index = 0; index < 6; index += 1) {
      statuses.push((await semanticCall(userFixture, { user: userFixture.accounts['semantic-user'] })).status)
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429])
  } finally {
    await userFixture.close()
  }

  const ipFixture = await startSemanticServer({
    provider,
    users: [
      { name: 'semantic-ip-a' },
      { name: 'semantic-ip-b' },
      { name: 'semantic-ip-c' },
      { name: 'semantic-ip-d' },
    ],
  })
  try {
    const statuses = []
    for (let index = 0; index < 16; index += 1) {
      const user = ipFixture.accounts[['semantic-ip-a', 'semantic-ip-b', 'semantic-ip-c', 'semantic-ip-d'][index % 4]]
      statuses.push((await semanticCall(ipFixture, { user })).status)
    }
    assert.deepEqual(statuses, [...Array(15).fill(200), 429])
  } finally {
    await ipFixture.close()
  }
})

test('semantic analysis rejects concurrent requests from the same developer', async () => {
  let signalProviderStarted
  let releaseProvider
  const providerStarted = new Promise((resolve) => { signalProviderStarted = resolve })
  const provider = createMockSemanticProvider(async (_input, hooks) => {
    hooks.onRequestStart()
    signalProviderStarted()
    await new Promise((resolve) => { releaseProvider = resolve })
    hooks.onResponseReceived()
    return semanticOutput()
  })
  const fixture = await startSemanticServer({ provider })
  const user = fixture.accounts['semantic-user']

  try {
    const firstRequest = semanticCall(fixture, { user })
    await providerStarted
    const concurrent = await semanticCall(fixture, { user })
    assert.equal(concurrent.status, 409)
    releaseProvider()
    assert.equal((await firstRequest).status, 200)
  } finally {
    releaseProvider?.()
    await fixture.close()
  }
})

test('semantic analysis maps provider failures, timeout, and missing API key safely', async () => {
  const failed = await startSemanticServer({
    provider: createMockSemanticProvider(async (_input, hooks) => {
      hooks.onRequestStart()
      throw new GeminiSemanticProviderError('PROVIDER_FAILURE')
    }),
  })
  try {
    const response = await semanticCall(failed, { user: failed.accounts['semantic-user'] })
    assert.equal(response.status, 503)
    assert.equal(response.body.error, 'provider-unavailable')
    assert.equal(response.body.diagnostics.providerInvocationStarted, true)
    assert.equal(response.body.diagnostics.providerResponseReceived, false)
  } finally {
    await failed.close()
  }

  const timedOut = await startSemanticServer({
    provider: createMockSemanticProvider(async (_input, hooks) => {
      hooks.onRequestStart()
      throw new GeminiSemanticProviderError('TIMEOUT')
    }),
  })
  try {
    const response = await semanticCall(timedOut, { user: timedOut.accounts['semantic-user'] })
    assert.equal(response.status, 504)
    assert.equal(response.body.error, 'provider-timeout')
    assert.equal(response.body.diagnostics.providerInvocationStarted, true)
  } finally {
    await timedOut.close()
  }

  const deadline = await startSemanticServer({
    semanticProviderDeadlineMs: 25,
    provider: createMockSemanticProvider((_input, { signal, onRequestStart }) => {
      onRequestStart()
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new GeminiSemanticProviderError('CANCELLED')), { once: true })
      })
    }),
  })
  try {
    const response = await semanticCall(deadline, { user: deadline.accounts['semantic-user'] })
    assert.equal(response.status, 504)
    assert.equal(response.body.error, 'provider-timeout')
    assert.equal(response.body.diagnostics.providerInvocationStarted, true)
    assert.equal(response.body.diagnostics.providerResponseReceived, false)
  } finally {
    await deadline.close()
  }

  const unavailable = await startSemanticServer()
  try {
    const response = await semanticCall(unavailable, { user: unavailable.accounts['semantic-user'] })
    assert.equal(response.status, 503)
    assert.equal(response.body.error, 'provider-unavailable')
    assert.equal(response.body.diagnostics.providerInvocationStarted, false)
    assert.equal(response.body.diagnostics.providerResponseReceived, false)
  } finally {
    await unavailable.close()
  }
})

test('semantic analysis errors and logs do not disclose reflection text, API keys, or bearer tokens', async () => {
  const fakeApiKey = 'TEST_GEMINI_KEY_MUST_NOT_LEAK'
  const reflection = 'TEST_REFLECTION_MUST_NOT_LEAK'
  let user
  let returnInvalidOutput = false
  const fixture = await startSemanticServer({
    provider: createMockSemanticProvider(async (_input, hooks) => {
      hooks.onRequestStart()
      if (!returnInvalidOutput) throw new Error(`provider failed ${fakeApiKey} ${reflection} ${user.token}`)
      hooks.onResponseReceived()
      return {
        ...semanticOutput(),
        [fakeApiKey]: reflection,
        [reflection]: user.token,
        [user.token]: fakeApiKey,
      }
    }),
  })
  user = fixture.accounts['semantic-user']

  const logMethods = ['log', 'info', 'warn', 'error']
  const originalMethods = Object.fromEntries(logMethods.map((method) => [method, console[method]]))
  const capturedLogs = []
  for (const method of logMethods) {
    console[method] = (...args) => capturedLogs.push(args.map(String).join(' '))
  }

  try {
    const request = {
      user,
      body: {
        gateId: SEMANTIC_GATE_ID,
        stageId: SEMANTIC_STAGE_ID,
        fields: { ...SEMANTIC_FIELDS, reflection },
      },
    }
    const response = await semanticCall(fixture, request)
    assert.equal(response.status, 503)
    assert.equal(response.body.error, 'provider-unavailable')
    for (const sensitiveValue of [fakeApiKey, reflection, user.token]) {
      assert.equal(response.text.includes(sensitiveValue), false)
      assert.equal(capturedLogs.join('\n').includes(sensitiveValue), false)
    }

    returnInvalidOutput = true
    const invalidOutput = await semanticCall(fixture, request)
    assert.equal(invalidOutput.status, 502)
    assert.equal(invalidOutput.body.error, 'invalid-provider-output')
    assert.equal(invalidOutput.body.validation.valid, false)
    assert.equal(Object.hasOwn(invalidOutput.body, 'raw'), false)
    for (const sensitiveValue of [fakeApiKey, reflection, user.token]) {
      assert.equal(invalidOutput.text.includes(sensitiveValue), false)
      assert.equal(capturedLogs.join('\n').includes(sensitiveValue), false)
    }
  } finally {
    for (const method of logMethods) console[method] = originalMethods[method]
    await fixture.close()
  }
})

test('commitment API requires verified authentication and isolates every user-owned operation', async (t) => {
  const fixture = await startCommitmentServer()
  t.after(fixture.close)
  const owner = fixture.accounts['commitment-owner']
  const other = fixture.accounts['commitment-other']
  const unverified = fixture.accounts['commitment-unverified']

  assert.equal((await commitmentCall(fixture.base)).status, 401)
  assert.equal((await commitmentCall(fixture.base, { token: 'not-a-bearer-token' })).status, 401)
  assert.equal((await commitmentCall(fixture.base, { user: unverified })).status, 403)
  assert.deepEqual((await commitmentCall(fixture.base, { user: owner })).body, {
    active: null,
    history: [],
    nextCursor: null,
  })

  const accepted = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user: owner,
    body: commitmentAcceptBody(),
    idempotencyKey: 'owner-private-accept',
  })
  assert.equal(accepted.status, 201)
  const id = accepted.body.commitment.id
  assert.equal(Object.hasOwn(accepted.body.commitment, 'userId'), false)

  const otherHistory = await commitmentCall(fixture.base, { user: other })
  assert.equal(otherHistory.status, 200)
  assert.deepEqual(otherHistory.body.history, [])
  assert.equal(otherHistory.body.active, null)

  const foreignRequests = [
    { path: `/api/commitments/${id}/extend`, body: { extensionHours: 1 } },
    { path: `/api/commitments/${id}/complete`, body: {} },
    { path: `/api/commitments/${id}/abandon`, body: {} },
    { path: `/api/commitments/${id}/recover`, body: commitmentAcceptBody() },
  ]
  for (const [index, request] of foreignRequests.entries()) {
    const response = await commitmentCall(fixture.base, {
      method: 'POST',
      ...request,
      user: other,
      idempotencyKey: `foreign-operation-${index}`,
    })
    assert.equal(response.status, 404, request.path)
    assert.deepEqual(response.body, { error: 'commitment-not-found' }, request.path)
  }
  assert.equal((await commitmentCall(fixture.base, { user: other, path: `/api/commitments?userId=${owner.userId}` })).status, 400)
  assert.equal((await commitmentCall(fixture.base, { user: owner })).body.active.id, id)
})

test('commitment API rejects malformed, oversized, and non-canonical requests', async (t) => {
  const fixture = await startCommitmentServer({
    rateLimits: { writePerUser: 500, writePerIp: 1000, readPerUser: 500, readPerIp: 1000 },
  })
  t.after(fixture.close)
  const user = fixture.accounts['commitment-owner']

  for (const contentType of [null, 'text/plain']) {
    const response = await commitmentCall(fixture.base, {
      method: 'POST',
      path: '/api/commitments',
      user,
      body: commitmentAcceptBody(),
      contentType,
      idempotencyKey: 'wrong-content-type',
    })
    assert.equal(response.status, 415)
  }

  for (const rawBody of ['{', '[]', 'null', '"not-an-object"']) {
    const response = await commitmentCall(fixture.base, {
      method: 'POST',
      path: '/api/commitments',
      user,
      rawBody,
      idempotencyKey: `malformed-${rawBody.length}`,
    })
    assert.equal(response.status, 400)
  }

  assert.equal((await commitmentCall(fixture.base, {
    method: 'POST', path: '/api/commitments', user, body: commitmentAcceptBody(),
  })).status, 400)
  for (const [index, idempotencyKey] of ['', 'bad key', 'system:reserved', 'x'.repeat(129)].entries()) {
    const response = await commitmentCall(fixture.base, {
      method: 'POST',
      path: '/api/commitments',
      user,
      body: commitmentAcceptBody(),
      idempotencyKey,
    })
    assert.equal(response.status, 400, `invalid key ${index}`)
  }

  const forbiddenFields = [
    { userId: user.userId },
    { acceptedAt: COMMITMENT_BASE_TIME },
    { completedAt: COMMITMENT_BASE_TIME },
    { status: 'ACTIVE' },
    { xp: 100 },
    { rewards: { xp: 100 } },
    { attributes: { discipline: 99 } },
    { progression: { gateCompleted: true } },
  ]
  for (const [index, extra] of forbiddenFields.entries()) {
    const response = await commitmentCall(fixture.base, {
      method: 'POST',
      path: '/api/commitments',
      user,
      body: { ...commitmentAcceptBody(), ...extra },
      idempotencyKey: `forbidden-field-${index}`,
    })
    assert.equal(response.status, 400, Object.keys(extra)[0])
  }

  const invalidAcceptBodies = [
    commitmentAcceptBody({ gateId: 'not-a-canonical-gate' }),
    commitmentAcceptBody({ questId: 'not-a-canonical-stage' }),
    commitmentAcceptBody({ durationHours: 23 }),
    commitmentAcceptBody({ durationHours: 24.5 }),
    commitmentAcceptBody({ timeZone: 'Mars/Olympus' }),
  ]
  for (const [index, body] of invalidAcceptBodies.entries()) {
    const response = await commitmentCall(fixture.base, {
      method: 'POST',
      path: '/api/commitments',
      user,
      body,
      idempotencyKey: `invalid-accept-${index}`,
    })
    assert.equal(response.status, 400)
  }

  assert.equal((await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments/not-a-uuid/complete',
    user,
    body: {},
    idempotencyKey: 'bad-resource-id',
  })).status, 400)
  assert.equal((await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${randomUUID()}/complete`,
    user,
    body: {},
    idempotencyKey: 'unknown-resource-id',
  })).status, 404)

  const oversized = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    rawBody: JSON.stringify({ payload: 'x'.repeat(9 * 1024) }),
    idempotencyKey: 'oversized-body',
  })
  assert.equal(oversized.status, 413)
  assert.equal((await commitmentCall(fixture.base, { user, path: '/api/commitments?limit=51' })).status, 400)
})

test('commitment API accepts, extends, completes, and abandons using server time without changing saves', async (t) => {
  let now = new Date(COMMITMENT_BASE_TIME)
  const fixture = await startCommitmentServer({ clock: () => new Date(now) })
  t.after(fixture.close)
  const user = fixture.accounts['commitment-owner']
  const saveBefore = fixture.db.prepare(
    'select state, updated_at, revision, device_id from saves where user_id=?',
  ).get(user.userId)

  const accepted = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body: commitmentAcceptBody(),
    idempotencyKey: 'lifecycle-accept',
  })
  assert.equal(accepted.status, 201)
  assert.equal(accepted.body.commitment.acceptedAt, COMMITMENT_BASE_TIME)
  assert.equal(accepted.body.commitment.deadlineAt, '2026-11-19T10:00:00.000Z')

  const id = accepted.body.commitment.id
  now = new Date('2026-11-18T11:00:00.000Z')
  const extended = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${id}/extend`,
    user,
    body: { extensionHours: 24 },
    idempotencyKey: 'lifecycle-extend',
  })
  assert.equal(extended.status, 200)
  assert.equal(extended.body.commitment.extensionUsed, true)
  assert.equal(extended.body.commitment.deadlineAt, '2026-11-20T10:00:00.000Z')
  assert.equal((await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${id}/extend`,
    user,
    body: { extensionHours: 1 },
    idempotencyKey: 'lifecycle-extend-again',
  })).status, 409)

  now = new Date(Date.parse(extended.body.commitment.deadlineAt) - 1)
  const completed = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${id}/complete`,
    user,
    body: {},
    idempotencyKey: 'lifecycle-complete',
  })
  assert.equal(completed.status, 200)
  assert.equal(completed.body.commitment.status, 'COMPLETED_ON_TIME')
  assert.equal(completed.body.commitment.completedAt, '2026-11-20T09:59:59.999Z')
  assert.equal((await commitmentCall(fixture.base, { user })).body.active, null)

  const second = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body: commitmentAcceptBody(),
    idempotencyKey: 'lifecycle-abandon-accept',
  })
  assert.equal(second.status, 201)
  now = new Date(second.body.commitment.deadlineAt)
  const extensionAtDeadline = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${second.body.commitment.id}/extend`,
    user,
    body: { extensionHours: 1 },
    idempotencyKey: 'lifecycle-extension-at-deadline',
  })
  assert.equal(extensionAtDeadline.status, 409)
  const abandoned = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${second.body.commitment.id}/abandon`,
    user,
    body: {},
    idempotencyKey: 'lifecycle-abandon',
  })
  assert.equal(abandoned.status, 200)
  assert.equal(abandoned.body.commitment.status, 'ABANDONED')

  const saveAfter = fixture.db.prepare(
    'select state, updated_at, revision, device_id from saves where user_id=?',
  ).get(user.userId)
  assert.deepEqual(saveAfter, saveBefore)
})

test('commitment API reconciles expiry, preserves MISSED, and links recovery', async (t) => {
  let now = new Date(COMMITMENT_BASE_TIME)
  const fixture = await startCommitmentServer({ clock: () => new Date(now) })
  t.after(fixture.close)
  const user = fixture.accounts['commitment-owner']
  const saveBefore = fixture.db.prepare(
    'select state, updated_at, revision, device_id from saves where user_id=?',
  ).get(user.userId)
  const accepted = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body: commitmentAcceptBody(),
    idempotencyKey: 'expiry-accept',
  })
  assert.equal(accepted.status, 201)
  const originalId = accepted.body.commitment.id
  now = new Date(Date.parse(accepted.body.commitment.deadlineAt) + 1)

  const overview = await commitmentCall(fixture.base, { user })
  assert.equal(overview.status, 200)
  assert.equal(overview.body.active, null)
  const missed = overview.body.history.find((entry) => entry.commitment.id === originalId)
  assert.equal(missed.commitment.status, 'MISSED')
  const missedRow = fixture.db.prepare(
    'select status, accepted_at, deadline_at, completed_at, updated_at from commitments where id=?',
  ).get(originalId)

  const lateReport = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${originalId}/complete`,
    user,
    body: {},
    idempotencyKey: 'expiry-late-report',
  })
  assert.equal(lateReport.status, 200)
  assert.equal(lateReport.body.lateReport, true)
  assert.equal(lateReport.body.commitment.status, 'MISSED')

  const recoveryBody = commitmentAcceptBody({ durationHours: 48, timeZone: 'America/New_York' })
  const recovery = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${originalId}/recover`,
    user,
    body: recoveryBody,
    idempotencyKey: 'expiry-recovery',
  })
  assert.equal(recovery.status, 201)
  assert.equal(recovery.body.commitment.recoveryForId, originalId)
  assert.notEqual(recovery.body.commitment.id, originalId)

  const recoveryReplay = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${originalId}/recover`,
    user,
    body: recoveryBody,
    idempotencyKey: 'expiry-recovery',
  })
  assert.equal(recoveryReplay.status, 201)
  assert.equal(recoveryReplay.body.commitment.id, recovery.body.commitment.id)
  assert.equal((await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${recovery.body.commitment.id}/recover`,
    user,
    body: recoveryBody,
    idempotencyKey: 'recovery-wrong-state',
  })).status, 409)

  const originalAfterRecovery = fixture.db.prepare(
    'select status, accepted_at, deadline_at, completed_at, updated_at from commitments where id=?',
  ).get(originalId)
  assert.deepEqual(originalAfterRecovery, missedRow)
  assert.ok(missed.events.some((event) => event.eventType === 'MISSED'))
  const finalView = await commitmentCall(fixture.base, { user })
  const finalOriginal = finalView.body.history.find((entry) => entry.commitment.id === originalId)
  assert.equal(finalOriginal.commitment.status, 'MISSED')
  assert.ok(finalOriginal.events.some((event) => event.eventType === 'LATE_REPORT_RECEIVED'))
  assert.deepEqual(fixture.db.prepare(
    'select state, updated_at, revision, device_id from saves where user_id=?',
  ).get(user.userId), saveBefore)
})

test('commitment API history is isolated, bounded, cursor-stable, and exposes safe event summaries', async (t) => {
  const fixture = await startCommitmentServer({
    rateLimits: { writePerUser: 500, writePerIp: 1000, readPerUser: 500, readPerIp: 1000 },
  })
  t.after(fixture.close)
  const user = fixture.accounts['commitment-owner']
  const userId = user.userId
  const inserted = []
  for (let index = 0; index < 53; index += 1) {
    const id = randomUUID()
    const acceptedAt = new Date(Date.parse(COMMITMENT_BASE_TIME) - index * 1000).toISOString()
    const deadlineAt = new Date(Date.parse(acceptedAt) + 24 * 60 * 60 * 1000).toISOString()
    fixture.db.prepare(`
      insert into commitments(
        id,user_id,gate_id,quest_id,accepted_at,deadline_at,time_zone,status,completed_at,
        recovery_for_id,extension_used,created_at,updated_at
      ) values(?,?,?,?,?,?,?,'ABANDONED',null,null,0,?,?)
    `).run(id, userId, COMMITMENT_GATE_ID, COMMITMENT_STAGE_ID, acceptedAt, deadlineAt, 'UTC', acceptedAt, acceptedAt)
    inserted.push({ id, acceptedAt })
  }
  for (let index = 0; index < 25; index += 1) {
    fixture.db.prepare(`
      insert into commitment_events(id,commitment_id,user_id,event_type,recorded_at,idempotency_key,metadata_json)
      values(?,?,?,'ACCEPTED',?,?,?)
    `).run(
      randomUUID(),
      inserted[0].id,
      userId,
      new Date(Date.parse(COMMITMENT_BASE_TIME) + index).toISOString(),
      `private-idempotency-${index}`,
      JSON.stringify({ private: 'private-event-metadata' }),
    )
  }

  const firstDefaultPage = await commitmentCall(fixture.base, { user })
  assert.equal(firstDefaultPage.status, 200)
  assert.equal(firstDefaultPage.body.history.length, 50)
  assert.ok(firstDefaultPage.body.nextCursor)
  const exposed = firstDefaultPage.body.history[0]
  assert.equal(exposed.events.length, 20)
  assert.equal(exposed.eventsTruncated, true)
  assert.deepEqual(Object.keys(exposed.events[0]).sort(), ['eventType', 'recordedAt'])
  assert.equal(Object.hasOwn(exposed.commitment, 'userId'), false)
  assert.equal(firstDefaultPage.text.includes('private-idempotency'), false)
  assert.equal(firstDefaultPage.text.includes('private-event-metadata'), false)

  const expected = fixture.db.prepare(
    'select id from commitments where user_id=? order by accepted_at desc, id desc',
  ).all(userId).map((row) => row.id)
  const observed = []
  let cursor = null
  do {
    const path = cursor
      ? `/api/commitments?limit=17&cursor=${encodeURIComponent(cursor)}`
      : '/api/commitments?limit=17'
    const page = await commitmentCall(fixture.base, { user, path })
    assert.equal(page.status, 200)
    assert.ok(page.body.history.length <= 17)
    observed.push(...page.body.history.map((entry) => entry.commitment.id))
    cursor = page.body.nextCursor
  } while (cursor)
  assert.deepEqual(observed, expected)
  assert.equal(new Set(observed).size, expected.length)

  const other = await commitmentCall(fixture.base, { user: fixture.accounts['commitment-other'] })
  assert.equal(other.status, 200)
  assert.deepEqual(other.body.history, [])
  assert.equal((await commitmentCall(fixture.base, { user, path: '/api/commitments?limit=51' })).status, 400)
})

test('commitment API replays idempotent results and rolls back failed event writes', async (t) => {
  const fixture = await startCommitmentServer()
  t.after(fixture.close)
  const user = fixture.accounts['commitment-owner']
  const body = commitmentAcceptBody()
  fixture.db.exec(`
    create trigger fail_commitment_http_event
    before insert on commitment_events
    begin select raise(abort, 'TEST_COMMITMENT_EVENT_FAILURE'); end;
  `)

  const logMethods = ['log', 'info', 'warn', 'error']
  const originalMethods = Object.fromEntries(logMethods.map((method) => [method, console[method]]))
  const capturedLogs = []
  for (const method of logMethods) console[method] = (...args) => capturedLogs.push(args.map(String).join(' '))
  let failed
  try {
    failed = await commitmentCall(fixture.base, {
      method: 'POST',
      path: '/api/commitments',
      user,
      body,
      idempotencyKey: 'atomic-http-failure',
    })
  } finally {
    for (const method of logMethods) console[method] = originalMethods[method]
  }
  assert.equal(failed.status, 500)
  assert.deepEqual(failed.body, { error: 'server-error' })
  assert.equal(failed.text.includes('TEST_COMMITMENT_EVENT_FAILURE'), false)
  assert.equal(capturedLogs.join('\n').includes('TEST_COMMITMENT_EVENT_FAILURE'), false)
  assert.equal(fixture.db.prepare('select count(*) as count from commitments where user_id=?').get(user.userId).count, 0)
  assert.equal(fixture.db.prepare('select count(*) as count from commitment_events where user_id=?').get(user.userId).count, 0)
  assert.equal(fixture.db.prepare('select count(*) as count from commitment_requests where user_id=?').get(user.userId).count, 0)

  fixture.db.exec('drop trigger fail_commitment_http_event')
  const accepted = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body,
    idempotencyKey: 'atomic-http-failure',
  })
  assert.equal(accepted.status, 201)
  const replay = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body,
    idempotencyKey: 'atomic-http-failure',
  })
  assert.equal(replay.status, 201)
  assert.deepEqual(replay.body, accepted.body)

  const changedPayload = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body: commitmentAcceptBody({ durationHours: 48 }),
    idempotencyKey: 'atomic-http-failure',
  })
  assert.equal(changedPayload.status, 409)
  const changedOperation = await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${accepted.body.commitment.id}/complete`,
    user,
    body: {},
    idempotencyKey: 'atomic-http-failure',
  })
  assert.equal(changedOperation.status, 409)
  assert.equal((await commitmentCall(fixture.base, {
    method: 'POST',
    path: `/api/commitments/${accepted.body.commitment.id}/abandon`,
    user,
    body: {},
    idempotencyKey: 'release-before-rejected-request',
  })).status, 200)

  const rejected = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body: commitmentAcceptBody({ questId: 'invalid-stage' }),
    idempotencyKey: 'rejected-business-result',
  })
  assert.equal(rejected.status, 400)
  assert.equal(rejected.body.error, 'invalid-stage')
  const rejectedReplay = await commitmentCall(fixture.base, {
    method: 'POST',
    path: '/api/commitments',
    user,
    body: commitmentAcceptBody({ questId: 'invalid-stage' }),
    idempotencyKey: 'rejected-business-result',
  })
  assert.equal(rejectedReplay.status, 400)
  assert.deepEqual(rejectedReplay.body, rejected.body)
  assert.equal(fixture.db.prepare('select count(*) as count from commitments where user_id=?').get(user.userId).count, 1)
  assert.equal(fixture.db.prepare(
    "select count(*) as count from commitment_events where user_id=? and event_type='ACCEPTED'",
  ).get(user.userId).count, 1)
})

test('concurrent commitment HTTP requests create one transition and preserve the winning terminal state', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mythic-commitment-http-'))
  const dbPath = path.join(directory, 'commitments.sqlite')
  let dbA
  let dbB
  let serverA
  let serverB
  t.after(async () => {
    if (serverB) await serverB.close()
    if (serverA) await serverA.close()
    if (dbB) dbB.close()
    if (dbA) dbA.close()
    await rm(directory, { recursive: true, force: true })
  })
  dbA = openDb(dbPath)
  const owner = addCommitmentAccount(dbA, { name: 'commitment-concurrent' })
  dbB = openDb(dbPath)
  const rateLimits = { writePerUser: 1000, writePerIp: 1000, readPerUser: 1000, readPerIp: 1000 }
  serverA = await startCommitmentHttpServer(dbA, { rateLimits })
  serverB = await startCommitmentHttpServer(dbB, { rateLimits })

  const duplicateRequests = await Promise.all([
    commitmentCall(serverA.base, {
      method: 'POST', path: '/api/commitments', user: owner,
      body: commitmentAcceptBody(), idempotencyKey: 'concurrent-same-request',
    }),
    commitmentCall(serverB.base, {
      method: 'POST', path: '/api/commitments', user: owner,
      body: commitmentAcceptBody(), idempotencyKey: 'concurrent-same-request',
    }),
  ])
  assert.deepEqual(duplicateRequests.map((response) => response.status), [201, 201])
  assert.equal(duplicateRequests[0].body.commitment.id, duplicateRequests[1].body.commitment.id)
  const firstId = duplicateRequests[0].body.commitment.id
  assert.equal(dbA.prepare('select count(*) as count from commitments where user_id=?').get(owner.userId).count, 1)
  assert.equal(dbA.prepare(
    "select count(*) as count from commitment_events where commitment_id=? and event_type='ACCEPTED'",
  ).get(firstId).count, 1)
  assert.equal(dbA.prepare(
    'select count(*) as count from commitment_requests where user_id=? and idempotency_key=?',
  ).get(owner.userId, 'concurrent-same-request').count, 1)

  assert.equal((await commitmentCall(serverA.base, {
    method: 'POST', path: `/api/commitments/${firstId}/abandon`, user: owner,
    body: {}, idempotencyKey: 'concurrent-release-active',
  })).status, 200)
  const next = await commitmentCall(serverA.base, {
    method: 'POST', path: '/api/commitments', user: owner,
    body: commitmentAcceptBody(), idempotencyKey: 'concurrent-terminal-accept',
  })
  assert.equal(next.status, 201)
  const nextId = next.body.commitment.id
  const terminalResponses = await Promise.all([
    commitmentCall(serverA.base, {
      method: 'POST', path: `/api/commitments/${nextId}/complete`, user: owner,
      body: {}, idempotencyKey: 'concurrent-terminal-complete',
    }),
    commitmentCall(serverB.base, {
      method: 'POST', path: `/api/commitments/${nextId}/abandon`, user: owner,
      body: {}, idempotencyKey: 'concurrent-terminal-abandon',
    }),
  ])
  assert.deepEqual(terminalResponses.map((response) => response.status).sort(), [200, 409])
  const finalStatus = dbA.prepare('select status from commitments where id=?').get(nextId).status
  assert.ok(['COMPLETED_ON_TIME', 'ABANDONED'].includes(finalStatus))
  assert.equal(dbA.prepare(`
    select count(*) as count from commitment_events
    where commitment_id=? and event_type in ('COMPLETED_ON_TIME','COMPLETED_LATE','ABANDONED','MISSED')
  `).get(nextId).count, 1)
})

test('commitment API enforces independent per-user and per-IP read and write limits', async (t) => {
  const userLimited = await startCommitmentServer({
    rateLimits: { writePerUser: 1, writePerIp: 100, readPerUser: 1, readPerIp: 100 },
  })
  t.after(userLimited.close)
  const user = userLimited.accounts['commitment-owner']
  assert.equal((await commitmentCall(userLimited.base, { user })).status, 200)
  const readBlocked = await commitmentCall(userLimited.base, { user })
  assert.equal(readBlocked.status, 429)
  assert.ok(readBlocked.headers.get('retry-after'))
  const firstWrite = await commitmentCall(userLimited.base, {
    method: 'POST', path: '/api/commitments', user,
    body: commitmentAcceptBody(), idempotencyKey: 'limit-user-write-1',
  })
  assert.equal(firstWrite.status, 201)
  const writeBlocked = await commitmentCall(userLimited.base, {
    method: 'POST', path: '/api/commitments', user,
    body: commitmentAcceptBody(), idempotencyKey: 'limit-user-write-2',
  })
  assert.equal(writeBlocked.status, 429)
  assert.ok(writeBlocked.headers.get('retry-after'))

  const ipReadLimited = await startCommitmentServer({
    rateLimits: { writePerUser: 100, writePerIp: 100, readPerUser: 100, readPerIp: 1 },
  })
  t.after(ipReadLimited.close)
  assert.equal((await commitmentCall(ipReadLimited.base, { user: ipReadLimited.accounts['commitment-owner'] })).status, 200)
  const ipReadBlocked = await commitmentCall(ipReadLimited.base, { user: ipReadLimited.accounts['commitment-other'] })
  assert.equal(ipReadBlocked.status, 429)
  assert.ok(ipReadBlocked.headers.get('retry-after'))

  const ipWriteLimited = await startCommitmentServer({
    rateLimits: { writePerUser: 100, writePerIp: 1, readPerUser: 100, readPerIp: 100 },
  })
  t.after(ipWriteLimited.close)
  const ownerWrite = await commitmentCall(ipWriteLimited.base, {
    method: 'POST', path: '/api/commitments', user: ipWriteLimited.accounts['commitment-owner'],
    body: commitmentAcceptBody(), idempotencyKey: 'limit-ip-write-1',
  })
  assert.equal(ownerWrite.status, 201)
  const ipWriteBlocked = await commitmentCall(ipWriteLimited.base, {
    method: 'POST', path: '/api/commitments', user: ipWriteLimited.accounts['commitment-other'],
    body: commitmentAcceptBody(), idempotencyKey: 'limit-ip-write-2',
  })
  assert.equal(ipWriteBlocked.status, 429)
  assert.ok(ipWriteBlocked.headers.get('retry-after'))
})
