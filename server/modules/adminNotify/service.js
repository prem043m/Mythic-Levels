import crypto from 'node:crypto'
import { asClock } from '../../platform/clock.js'

const VALID_KINDS = new Set([
  'account.registered',
  'account.verified',
  'progression.first-stage-accepted',
  'admin.test',
])

const MAX_ATTEMPTS = 5

export function getAdminNotifyConfig(env = process.env) {
  const to = typeof env?.ADMIN_NOTIFY_EMAIL === 'string' ? env.ADMIN_NOTIFY_EMAIL.trim() : ''
  const includeEmailRaw = String(env?.ADMIN_NOTIFY_INCLUDE_EMAIL || '').trim().toLowerCase()
  const includeEmail = includeEmailRaw === 'true' || includeEmailRaw === '1'
  const parsedMax = Number(env?.ADMIN_NOTIFY_MAX_PER_HOUR)
  const maxPerHour = Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : 10
  return {
    enabled: Boolean(to),
    to,
    includeEmail,
    maxPerHour,
    maxAttempts: MAX_ATTEMPTS,
  }
}

export function sanitizeUsername(raw) {
  return [...String(raw || 'unknown')]
    .map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || 'unknown'
}

export function maskEmail(rawEmail) {
  if (typeof rawEmail !== 'string' || !rawEmail.includes('@')) return '(none)'
  const [local, domain] = rawEmail.trim().split('@')
  if (!domain) return '(none)'
  const visible = local.length > 1 ? local[0] : '*'
  return `${visible}***@${domain}`
}

export function formatIstTime(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput)
  if (!Number.isFinite(d.getTime())) return 'unknown IST'
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(d)
  return `${formatted} IST`
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function collectAccountStats(db, userId, clk) {
  const todayKey = clk.iso().slice(0, 10)
  const totalAccounts = db.prepare('select count(*) as c from users').get()?.c || 0
  const verifiedAccounts = db.prepare('select count(*) as c from users where email_verified_at is not null').get()?.c || 0
  const unverifiedAccounts = Math.max(0, totalAccounts - verifiedAccounts)
  const signupsToday = db.prepare('select count(*) as c from users where substr(created_at, 1, 10) = ?').get(todayKey)?.c || 0

  let userRow = null
  let firstStageDone = false
  if (userId) {
    userRow = db.prepare('select id, username, email, email_verified_at from users where id=?').get(userId) || null
    const acceptedEval = db.prepare("select 1 from stage_evaluations where user_id=? and decision='ACCEPTED' limit 1").get(userId)
    if (acceptedEval) {
      firstStageDone = true
    } else {
      const progRow = db.prepare('select state_json from progression_state where user_id=?').get(userId)
      if (progRow?.state_json) {
        try {
          const parsed = JSON.parse(progRow.state_json)
          const gates = parsed?.progress?.gates || {}
          firstStageDone = Object.values(gates).some((g) =>
            Object.values(g?.days || {}).some((d) => Boolean(d?.completedAt)),
          )
        } catch {
          firstStageDone = false
        }
      }
    }
  }

  return {
    totalAccounts,
    verifiedAccounts,
    unverifiedAccounts,
    signupsToday,
    userRow,
    firstStageDone,
  }
}

export function buildAdminNotifyEmail(payload) {
  const subject = `[Mythic Levels] ${payload.kind} — ${sanitizeUsername(payload.username)}`
  const lines = [
    `Event: ${payload.kind}`,
    `Time (IST): ${payload.occurredAtIst}`,
    `Username: ${sanitizeUsername(payload.username)}`,
    `Email: ${payload.email}`,
    `Account status: verified=${payload.verified ? 'yes' : 'no'}, first_stage_done=${payload.firstStageDone ? 'yes' : 'no'}`,
    `Totals: accounts=${payload.totalAccounts}, verified=${payload.verifiedAccounts}, unverified=${payload.unverifiedAccounts}, signups_today=${payload.signupsToday}`,
  ]
  const text = lines.join('\n')
  const html = `<div style="font-family:monospace;line-height:1.5">${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}</div>`
  return { subject, text, html }
}

export function buildAdminDigestEmail(payloads) {
  const latest = payloads[payloads.length - 1]
  const subject = `[Mythic Levels] Admin Digest (${payloads.length} events)`
  const header = [
    `Admin Notification Digest (${payloads.length} events rolled over hourly cap)`,
    `Latest totals: accounts=${latest.totalAccounts}, verified=${latest.verifiedAccounts}, unverified=${latest.unverifiedAccounts}, signups_today=${latest.signupsToday}`,
    '',
  ]
  const items = payloads.map((p, idx) =>
    `${idx + 1}. [${p.occurredAtIst}] ${p.kind} | user=${sanitizeUsername(p.username)} | email=${p.email} | verified=${p.verified ? 'yes' : 'no'} | first_stage_done=${p.firstStageDone ? 'yes' : 'no'}`,
  )
  const text = [...header, ...items].join('\n')
  const html = `<div style="font-family:monospace;line-height:1.5">${[...header, ...items].map((l) => `<p>${escapeHtml(l)}</p>`).join('')}</div>`
  return { subject, text, html }
}

export function enqueueAdminNotifyEvent({
  db,
  eventId,
  kind,
  userId = null,
  clock,
  env = process.env,
}) {
  const cfg = getAdminNotifyConfig(env)
  if (!cfg.enabled) return { enqueued: false, reason: 'DISABLED' }
  if (!VALID_KINDS.has(kind)) throw new TypeError(`Unsupported adminNotify kind: ${kind}`)
  if (!eventId || typeof eventId !== 'string') throw new TypeError('eventId is required')

  const clk = asClock(clock)
  const nowIso = clk.iso()
  const stats = collectAccountStats(db, userId, clk)
  const payload = {
    eventId,
    kind,
    occurredAtIst: formatIstTime(clk.now()),
    username: sanitizeUsername(stats.userRow?.username || (kind === 'admin.test' ? 'devconsole-test' : 'unknown')),
    email: cfg.includeEmail
      ? (stats.userRow?.email || '(none)')
      : maskEmail(stats.userRow?.email || (kind === 'admin.test' ? 'test@example.com' : '')),
    verified: Boolean(stats.userRow?.email_verified_at),
    firstStageDone: Boolean(stats.firstStageDone),
    totalAccounts: stats.totalAccounts,
    verifiedAccounts: stats.verifiedAccounts,
    unverifiedAccounts: stats.unverifiedAccounts,
    signupsToday: stats.signupsToday,
  }

  const info = db.prepare(`
    insert into admin_notify_outbox(
      id, event_id, kind, payload_json, status, attempts, next_attempt_at, last_error_code, created_at, sent_at
    ) values(?, ?, ?, ?, 'pending', 0, ?, null, ?, null)
    on conflict(event_id) do nothing
  `).run(crypto.randomUUID(), eventId, kind, JSON.stringify(payload), nowIso, nowIso)

  return { enqueued: info.changes > 0, duplicate: info.changes === 0, payload }
}

export async function flushAdminNotifyOutbox({
  db,
  delivery,
  clock,
  env = process.env,
}) {
  const cfg = getAdminNotifyConfig(env)
  if (!cfg.enabled) return { sent: 0, digested: 0, failed: 0, disabled: true }
  if (!delivery || typeof delivery.send !== 'function') {
    return { sent: 0, digested: 0, failed: 0, reason: 'NO_DELIVERY' }
  }

  const clk = asClock(clock)
  const nowMs = clk.nowMs()
  const nowIso = clk.iso()
  const oneHourAgoIso = new Date(nowMs - 3600_000).toISOString()

  const sentLastHour = db.prepare(`
    select count(distinct coalesce(sent_at, id)) as c
    from admin_notify_outbox
    where status in ('sent', 'digested') and sent_at >= ?
  `).get(oneHourAgoIso)?.c || 0

  const dueRows = db.prepare(`
    select id, event_id, kind, payload_json, attempts
    from admin_notify_outbox
    where status = 'pending' and (next_attempt_at is null or next_attempt_at <= ?)
    order by created_at asc, rowid asc
  `).all(nowIso)

  if (dueRows.length === 0) return { sent: 0, digested: 0, failed: 0 }

  let remainingAllowance = Math.max(0, cfg.maxPerHour - sentLastHour)
  let sent = 0
  let digested = 0
  let failed = 0

  const markFailure = (row, err) => {
    const nextAttempts = (Number(row.attempts) || 0) + 1
    const isFinal = nextAttempts >= cfg.maxAttempts
    const backoffMs = Math.min(3600_000, 1000 * (2 ** nextAttempts))
    const nextAttemptAt = new Date(nowMs + backoffMs).toISOString()
    const errorCode = String(err?.category || err?.code || 'DELIVERY_FAILED').slice(0, 64)
    db.prepare(`
      update admin_notify_outbox
      set status = ?, attempts = ?, next_attempt_at = ?, last_error_code = ?
      where id = ?
    `).run(isFinal ? 'failed' : 'pending', nextAttempts, isFinal ? null : nextAttemptAt, errorCode, row.id)
    failed += 1
  }

  const individualRows = dueRows.slice(0, remainingAllowance)
  const excessRows = dueRows.slice(remainingAllowance)

  for (const row of individualRows) {
    let payload
    try {
      payload = JSON.parse(row.payload_json)
    } catch {
      payload = { kind: row.kind, occurredAtIst: formatIstTime(clk.now()), username: 'unknown', email: '(none)', verified: false, firstStageDone: false, totalAccounts: 0, verifiedAccounts: 0, unverifiedAccounts: 0, signupsToday: 0 }
    }
    const emailMsg = buildAdminNotifyEmail(payload)
    try {
      await delivery.send({ to: cfg.to, ...emailMsg })
      db.prepare(`
        update admin_notify_outbox
        set status = 'sent', attempts = attempts + 1, next_attempt_at = null, last_error_code = null, sent_at = ?
        where id = ?
      `).run(nowIso, row.id)
      sent += 1
      remainingAllowance -= 1
    } catch (err) {
      markFailure(row, err)
    }
  }

  if (excessRows.length > 0) {
    const payloads = excessRows.map((row) => {
      try {
        return JSON.parse(row.payload_json)
      } catch {
        return { kind: row.kind, occurredAtIst: formatIstTime(clk.now()), username: 'unknown', email: '(none)', verified: false, firstStageDone: false, totalAccounts: 0, verifiedAccounts: 0, unverifiedAccounts: 0, signupsToday: 0 }
      }
    })
    const digestMsg = buildAdminDigestEmail(payloads)
    try {
      await delivery.send({ to: cfg.to, ...digestMsg })
      const updateStmt = db.prepare(`
        update admin_notify_outbox
        set status = 'digested', attempts = attempts + 1, next_attempt_at = null, last_error_code = null, sent_at = ?
        where id = ?
      `)
      for (const row of excessRows) {
        updateStmt.run(nowIso, row.id)
        digested += 1
      }
    } catch (err) {
      for (const row of excessRows) {
        markFailure(row, err)
      }
    }
  }

  return { sent, digested, failed }
}

export async function notifyAdminEvent({
  db,
  delivery,
  eventId,
  kind,
  userId = null,
  clock,
  env = process.env,
}) {
  try {
    const enq = enqueueAdminNotifyEvent({ db, eventId, kind, userId, clock, env })
    if (!enq.enqueued) return { ok: true, ...enq, sent: 0, digested: 0, failed: 0 }
    const flushed = await flushAdminNotifyOutbox({ db, delivery, clock, env })
    return { ok: true, ...enq, ...flushed }
  } catch (err) {
    return { ok: false, error: err?.message || 'admin-notify-error' }
  }
}

export function getAdminNotifyHealth({ db, env = process.env }) {
  const cfg = getAdminNotifyConfig(env)
  let pendingCount = 0
  let failedCount = 0
  let sentCount = 0
  let lastSentAt = null
  try {
    pendingCount = db.prepare("select count(*) as c from admin_notify_outbox where status='pending'").get()?.c || 0
    failedCount = db.prepare("select count(*) as c from admin_notify_outbox where status='failed'").get()?.c || 0
    sentCount = db.prepare("select count(*) as c from admin_notify_outbox where status in ('sent','digested')").get()?.c || 0
    lastSentAt = db.prepare("select sent_at from admin_notify_outbox where sent_at is not null order by sent_at desc limit 1").get()?.sent_at || null
  } catch {
    // Table may not exist before migrations
  }
  return {
    enabled: cfg.enabled,
    includeEmail: cfg.includeEmail,
    maxPerHour: cfg.maxPerHour,
    pendingCount,
    failedCount,
    sentCount,
    lastSentAt,
  }
}

export function startAdminNotifyOutboxTimer({
  db,
  delivery,
  clock,
  env = process.env,
  intervalMs = 60_000,
} = {}) {
  const cfg = getAdminNotifyConfig(env)
  if (!cfg.enabled || !delivery || typeof delivery.send !== 'function') {
    return () => {}
  }
  let inFlight = false
  const tick = async () => {
    if (inFlight) return
    inFlight = true
    try {
      await flushAdminNotifyOutbox({ db, delivery, clock, env })
    } catch {
      // Best-effort background retry
    } finally {
      inFlight = false
    }
  }
  const timer = setInterval(tick, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return () => clearInterval(timer)
}
