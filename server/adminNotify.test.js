import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createApp } from './index.js'
import { openDb } from './db.js'
import { registerUser, issueToken, markVerified } from './auth.js'
import { createMockEmailProvider } from './emailService.js'
import { createMutableClock } from './platform/clock.js'
import {
  enqueueAdminNotifyEvent,
  flushAdminNotifyOutbox,
  notifyAdminEvent,
  sanitizeUsername,
} from './modules/adminNotify/service.js'
import { runScenario } from './devconsole/scenarios.js'

function startTestServer({ clock = () => new Date('2026-12-25T10:00:00.000Z'), emailProvider = null, env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mythic-notify-test-'))
  const dbPath = path.join(dir, 'test.db')
  const db = openDb(dbPath)
  const provider = emailProvider || createMockEmailProvider()
  const app = createApp({
    db,
    staticDir: dir,
    otpVerifierSecret: 'test-otp-verifier-secret-at-least-32-bytes',
    emailProvider: provider,
    clock,
    semanticLabEnv: { SERVER_PROGRESSION: '1', SEMANTIC_REWARDS: '0', ...env },
  })
  const server = http.createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        base: `http://127.0.0.1:${port}`,
        db,
        provider,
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

test('PROOF[P-NOTIFY-01] exactly one email per signup to the configured address only (plus verify and first-stage-accepted)', async () => {
  const srv = await startTestServer({
    env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' },
  })
  try {
    const regRes = await fetch(`${srv.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'alice_seeker',
        password: 'StrongPassword123!',
        email: 'alice@dev.local',
      }),
    })
    assert.equal(regRes.status, 200)
    const regBody = await regRes.json()

    const adminSignupMsgs = srv.provider.outbox.filter((m) => m.to === 'ops-admin@dev.local')
    assert.equal(adminSignupMsgs.length, 1)
    assert.ok(adminSignupMsgs[0].subject.includes('account.registered'))

    // Negative control: user email only got verification email, never admin notifications
    const userMsgs = srv.provider.outbox.filter((m) => m.to === 'alice@dev.local')
    assert.equal(userMsgs.length, 1)
    assert.ok(!userMsgs[0].subject.includes('account.registered'))

    // Verify via link token -> account.verified
    const tokMatch = userMsgs[0].text.match(/token=([A-Za-z0-9._-]+)/)
    assert.ok(tokMatch?.[1])
    const verifyRes = await fetch(`${srv.base}/api/auth/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: tokMatch[1] }),
    })
    assert.equal(verifyRes.status, 200)
    assert.equal(
      srv.provider.outbox.filter((m) => m.to === 'ops-admin@dev.local' && m.subject.includes('account.verified')).length,
      1,
    )

    // First stage accepted -> progression.first-stage-accepted
    const subRes = await fetch(`${srv.base}/api/progression/stage-submissions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${regBody.token}`,
        'content-type': 'application/json',
        'idempotency-key': 'notify-stage-1',
      },
      body: JSON.stringify({
        gateId: 'beast-01',
        questId: 'beast-01-day-1',
        submission: {
          situation: 'At my desk in the morning with notifications off.',
          action: 'I focused on my core task for 25 minutes without checking my phone.',
          reflection: 'Removing visual triggers kept my attention steady throughout the block.',
        },
        durationMinutes: 25,
      }),
    })
    assert.equal(subRes.status, 200)
    assert.equal(
      srv.provider.outbox.filter((m) => m.to === 'ops-admin@dev.local' && m.subject.includes('progression.first-stage-accepted')).length,
      1,
    )
  } finally {
    await srv.close()
  }
})

test('PROOF[P-NOTIFY-02] transport failure still returns successful registration and retries with backoff', async () => {
  const clock = createMutableClock()
  clock.setTargetIso('2026-12-25T10:00:00.000Z')

  let failAdmin = true
  const sent = []
  const flakyProvider = {
    kind: 'flaky',
    async send(msg) {
      if (msg.to === 'ops-admin@dev.local' && failAdmin) {
        throw new Error('smtp-timeout')
      }
      sent.push(msg)
      return { provider: 'flaky', status: 'accepted', messageId: 'm1' }
    },
  }

  const srv = await startTestServer({
    clock,
    emailProvider: flakyProvider,
    env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' },
  })
  try {
    const regRes = await fetch(`${srv.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'resilient_user',
        password: 'StrongPassword123!',
        email: 'resilient@dev.local',
      }),
    })
    assert.equal(regRes.status, 200)

    const outboxRow = srv.db.prepare("select status, attempts, next_attempt_at from admin_notify_outbox where kind='account.registered'").get()
    assert.equal(outboxRow.status, 'pending')
    assert.equal(outboxRow.attempts, 1)
    assert.ok(outboxRow.next_attempt_at)

    // Negative control: before backoff expires, flush does not retry
    failAdmin = false
    const earlyFlush = await flushAdminNotifyOutbox({
      db: srv.db,
      delivery: flakyProvider,
      clock,
      env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' },
    })
    assert.equal(earlyFlush.sent, 0)

    // After backoff expires, flush delivers
    clock.addMs(10_000)
    const retryFlush = await flushAdminNotifyOutbox({
      db: srv.db,
      delivery: flakyProvider,
      clock,
      env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' },
    })
    assert.equal(retryFlush.sent, 1)
    assert.equal(sent.filter((m) => m.to === 'ops-admin@dev.local').length, 1)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-NOTIFY-03] no secrets or player text in body, IST timestamp present, and email masked unless ADMIN_NOTIFY_INCLUDE_EMAIL=true', async () => {
  const srv = await startTestServer({
    env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' },
  })
  try {
    const secretPw = 'UltraSecretPassword999!'
    const privateReflection = 'SECRET_PLAYER_REFLECTION_TEXT_SHOULD_NEVER_APPEAR'
    const regRes = await fetch(`${srv.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'masked_user',
        password: secretPw,
        email: 'maskedperson@dev.local',
      }),
    })
    const regBody = await regRes.json()
    markVerified(srv.db, regBody.userId || 1)

    await fetch(`${srv.base}/api/progression/stage-submissions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${regBody.token}`,
        'content-type': 'application/json',
        'idempotency-key': 'notify-secret-check',
      },
      body: JSON.stringify({
        gateId: 'beast-01',
        questId: 'beast-01-day-1',
        submission: {
          situation: 'Desk at dawn.',
          action: 'Focused for 25 minutes.',
          reflection: privateReflection,
        },
        durationMinutes: 25,
      }),
    })

    const adminMsgs = srv.provider.outbox.filter((m) => m.to === 'ops-admin@dev.local')
    assert.ok(adminMsgs.length >= 1)
    for (const msg of adminMsgs) {
      assert.ok(msg.text.includes('IST'), 'Timestamp must be in IST')
      assert.ok(msg.text.includes('m***@dev.local'), 'Email must be masked by default')
      assert.ok(!msg.text.includes('maskedperson@dev.local'), 'Raw email must not appear when includeEmail is false')
      assert.ok(!msg.text.includes(secretPw), 'Password must never appear')
      assert.ok(!msg.text.includes(regBody.token), 'Auth token must never appear')
      assert.ok(!msg.text.includes(privateReflection), 'Player reflection text must never appear')
    }

    // With ADMIN_NOTIFY_INCLUDE_EMAIL=true, raw email is included
    const res2 = await notifyAdminEvent({
      db: srv.db,
      delivery: srv.provider,
      eventId: 'account.verified:include-email-check',
      kind: 'account.verified',
      userId: 1,
      clock: () => new Date('2026-12-25T10:05:00.000Z'),
      env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local', ADMIN_NOTIFY_INCLUDE_EMAIL: 'true' },
    })
    assert.equal(res2.sent, 1)
    const lastMsg = srv.provider.outbox.at(-1)
    assert.ok(lastMsg.text.includes('maskedperson@dev.local'))
  } finally {
    await srv.close()
  }
})

test('PROOF[P-NOTIFY-04] username containing newlines is neutralized', async () => {
  const sanitized = sanitizeUsername('bad\r\nBcc: evil@attacker.com\nuser')
  assert.equal(/[\r\n]/.test(sanitized), false)
  assert.equal(sanitized, 'bad Bcc: evil@attacker.com user')

  const db = openDb(':memory:')
  const provider = createMockEmailProvider()
  const nowIso = '2026-12-25T10:00:00.000Z'
  const info = db.prepare(
    'insert into users(username, salt, hash, created_at, email) values(?, ?, ?, ?, ?)',
  ).run('line\r\nbreak_user', 's', 'h', nowIso, 'nl@dev.local')
  const userId = Number(info.lastInsertRowid)
  await notifyAdminEvent({
    db,
    delivery: provider,
    eventId: `account.registered:${userId}`,
    kind: 'account.registered',
    userId,
    clock: () => new Date(nowIso),
    env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' },
  })
  assert.equal(provider.outbox.length, 1)
  assert.equal(/[\r\n]/.test(provider.outbox[0].subject), false)
  const userLine = provider.outbox[0].text.split('\n').find((l) => l.startsWith('Username:'))
  assert.ok(userLine && !/[\r\n]/.test(userLine))
  assert.ok(userLine.includes('line break_user'))
  db.close()
})

test('PROOF[P-NOTIFY-05] unset ADMIN_NOTIFY_EMAIL sends nothing (with enabled negative control)', async () => {
  const srv = await startTestServer({
    env: { ADMIN_NOTIFY_EMAIL: '' },
  })
  try {
    const regRes = await fetch(`${srv.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'silent_user',
        password: 'StrongPassword123!',
        email: 'silent@dev.local',
      }),
    })
    assert.equal(regRes.status, 200)
    assert.equal(srv.db.prepare('select count(*) as c from admin_notify_outbox').get().c, 0)
    assert.equal(srv.provider.outbox.filter((m) => m.subject.includes('account.registered')).length, 0)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-NOTIFY-06] over-cap events roll into one digest email', async () => {
  const db = openDb(':memory:')
  const provider = createMockEmailProvider()
  const clock = () => new Date('2026-12-25T10:00:00.000Z')
  const env = { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local', ADMIN_NOTIFY_MAX_PER_HOUR: '2' }

  for (let i = 1; i <= 5; i += 1) {
    const reg = registerUser(db, `cap_user_${i}`, 'StrongPassword123!', `cap${i}@dev.local`, { clock })
    enqueueAdminNotifyEvent({
      db,
      eventId: `account.registered:${reg.userId}`,
      kind: 'account.registered',
      userId: reg.userId,
      clock,
      env,
    })
  }

  const res = await flushAdminNotifyOutbox({ db, delivery: provider, clock, env })
  assert.equal(res.sent, 2)
  assert.equal(res.digested, 3)
  // 2 individual emails + 1 digest email = 3 total emails
  assert.equal(provider.outbox.length, 3)
  assert.ok(provider.outbox[2].subject.includes('Admin Digest (3 events)'))
  db.close()
})

test('PROOF[P-NOTIFY-07] duplicate event_id sends once and devconsole signup-notify scenario passes', async () => {
  const db = openDb(':memory:')
  const provider = createMockEmailProvider()
  const clock = () => new Date('2026-12-25T10:00:00.000Z')
  const env = { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' }

  const reg = registerUser(db, 'dup_user', 'StrongPassword123!', 'dup@dev.local', { clock })
  const first = await notifyAdminEvent({
    db,
    delivery: provider,
    eventId: `account.registered:${reg.userId}`,
    kind: 'account.registered',
    userId: reg.userId,
    clock,
    env,
  })
  const second = await notifyAdminEvent({
    db,
    delivery: provider,
    eventId: `account.registered:${reg.userId}`,
    kind: 'account.registered',
    userId: reg.userId,
    clock,
    env,
  })
  assert.equal(first.enqueued, true)
  assert.equal(first.sent, 1)
  assert.equal(second.enqueued, false)
  assert.equal(second.duplicate, true)
  assert.equal(provider.outbox.length, 1)
  db.close()

  const scenario = await runScenario('signup-notify')
  assert.equal(scenario.status, 'PASS')
})

test('PROOF[P-NOTIFY-08] failed send is retried via 60s on-request check with no new event', async () => {
  let nowMs = Date.parse('2026-12-25T10:00:00.000Z')
  let failSend = true
  const outbox = []
  const flakyProvider = {
    async send(msg) {
      if (failSend && msg?.to === 'ops-admin@dev.local') {
        const err = new Error('temporary smtp down')
        err.code = 'SMTP_TEMP'
        throw err
      }
      outbox.push(msg)
      return { ok: true, id: `msg-${outbox.length}` }
    },
  }
  const clock = () => new Date(nowMs)
  const srv = await startTestServer({
    clock,
    emailProvider: flakyProvider,
    env: { ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local' },
  })
  try {
    const regRes = await fetch(`${srv.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'retry_only', password: 'StrongPassword123!', email: 'retry@dev.local' }),
    })
    assert.equal(regRes.status, 200)
    assert.equal(outbox.filter((m) => m.to === 'ops-admin@dev.local').length, 0)

    const beforeRow = srv.db.prepare("select status, attempts from admin_notify_outbox where kind='account.registered'").get()
    assert.equal(beforeRow.status, 'pending')
    assert.equal(beforeRow.attempts, 1)

    // Provider recovers; advance clock past 60s and send an unrelated GET /api/health (NO new event)
    failSend = false
    nowMs += 65_000
    const healthRes = await fetch(`${srv.base}/api/health`)
    assert.equal(healthRes.status, 200)

    const adminMsgs = outbox.filter((m) => m.to === 'ops-admin@dev.local' && m.subject.includes('account.registered'))
    assert.equal(adminMsgs.length, 1)
    const afterRow = srv.db.prepare("select status, attempts from admin_notify_outbox where kind='account.registered'").get()
    assert.equal(afterRow.status, 'sent')
    assert.equal(afterRow.attempts, 2)
  } finally {
    await srv.close()
  }
})

test('PROOF[P-NOTIFY-09] new Google account creates account.registered and account.verified (and repeat sign-in does not)', async () => {
  const originalFetch = globalThis.fetch
  const prevGoogleClientId = process.env.GOOGLE_CLIENT_ID
  process.env.GOOGLE_CLIENT_ID = 'test-google-client-id'
  const srv = await startTestServer({
    env: {
      ADMIN_NOTIFY_EMAIL: 'ops-admin@dev.local',
      GOOGLE_CLIENT_ID: 'test-google-client-id',
    },
  })
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      return new Response(
        JSON.stringify({
          aud: 'test-google-client-id',
          email: 'google_seeker@dev.local',
          email_verified: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return originalFetch(url, opts)
  }
  try {
    const first = await originalFetch(`${srv.base}/api/auth/google`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken: 'valid-google-id-token' }),
    })
    assert.equal(first.status, 200)

    const adminMsgs = srv.provider.outbox.filter((m) => m.to === 'ops-admin@dev.local')
    assert.equal(adminMsgs.filter((m) => m.subject.includes('account.registered')).length, 1)
    assert.equal(adminMsgs.filter((m) => m.subject.includes('account.verified')).length, 1)

    // Repeat Google sign-in for existing verified account does NOT emit new events
    const second = await originalFetch(`${srv.base}/api/auth/google`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken: 'valid-google-id-token' }),
    })
    assert.equal(second.status, 200)
    const adminMsgsAfter = srv.provider.outbox.filter((m) => m.to === 'ops-admin@dev.local')
    assert.equal(adminMsgsAfter.filter((m) => m.subject.includes('account.registered')).length, 1)
    assert.equal(adminMsgsAfter.filter((m) => m.subject.includes('account.verified')).length, 1)
  } finally {
    if (prevGoogleClientId === undefined) delete process.env.GOOGLE_CLIENT_ID
    else process.env.GOOGLE_CLIENT_ID = prevGoogleClientId
    globalThis.fetch = originalFetch
    await srv.close()
  }
})
