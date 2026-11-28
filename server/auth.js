import { scryptSync, randomBytes, randomInt, timingSafeEqual, createHash, createHmac } from 'node:crypto'
import { DEFAULT_SESSION_TTL_SECONDS, requireOtpVerifierSecret, resolveSessionTtlSeconds } from './securityConfig.js'
import { asClock, systemClock } from './platform/clock.js'

const sha = (s) => createHash('sha256').update(s).digest('hex')
const hashPw = (pw, salt) => scryptSync(pw, salt, 64)

export const normalizeEmail = (e) => String(e || '').trim().toLowerCase()
export const validEmail = (e) => e.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(e)
export const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 200

const toUser = (row) => row && { userId: row.id, username: row.username, email: row.email, verifiedAt: row.email_verified_at }

export function registerUser(db, username, password, email, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const name = String(username || '').trim().toLowerCase()
  const mail = normalizeEmail(email)
  if (!/^[a-z0-9_.-]{3,32}$/.test(name)) return { error: 'bad-username' }
  if (!validEmail(mail)) return { error: 'bad-email' }
  if (!validPassword(password)) return { error: 'weak-password' }
  const salt = randomBytes(16).toString('hex')
  try {
    const r = db.prepare('insert into users(username,salt,hash,created_at,email) values(?,?,?,?,?)')
      .run(name, salt, hashPw(password, salt).toString('hex'), clk.iso(), mail)
    return { userId: Number(r.lastInsertRowid), username: name, email: mail, verifiedAt: null }
  } catch (e) {
    return { error: /email/.test(String(e.message)) ? 'email-taken' : 'username-taken' }
  }
}

export function verifyUser(db, login, password) {
  const id = String(login || '').trim().toLowerCase()
  const row = db.prepare('select * from users where username=? or email=?').get(id, id)
  const given = hashPw(String(password || ''), row?.salt || '00'.repeat(16))
  return row && timingSafeEqual(given, Buffer.from(row.hash, 'hex')) ? toUser(row) : { error: 'invalid-credentials' }
}

export const getUser = (db, userId) => toUser(db.prepare('select * from users where id=?').get(userId))
export const findByEmail = (db, email) => toUser(db.prepare('select * from users where email=?').get(normalizeEmail(email)))

export function setPassword(db, userId, password) {
  const salt = randomBytes(16).toString('hex')
  db.prepare('update users set salt=?, hash=? where id=?').run(salt, hashPw(password, salt).toString('hex'), userId)
  db.prepare('delete from tokens where user_id=?').run(userId) // sign out everywhere
}

export function setEmail(db, userId, email) {
  const mail = normalizeEmail(email)
  if (!validEmail(mail)) return { error: 'bad-email' }
  try {
    db.prepare('update users set email=?, email_verified_at=null where id=?').run(mail, userId)
    return { email: mail }
  } catch { return { error: 'email-taken' } }
}

export const markVerified = (db, userId, clock = systemClock) => {
  const clk = asClock(clock)
  return db.prepare('update users set email_verified_at=? where id=?').run(clk.iso(), userId)
}

const otpVerifier = (secret, userId, code) => createHmac('sha256', secret)
  .update(`mythic-levels:email-verification-otp:v1:${userId}:${code}`)
  .digest('hex')

export function createVerificationChallenge(db, userId, ttlMs = 10 * 60e3, verifierSecret = process.env.OTP_VERIFIER_SECRET, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const secret = requireOtpVerifierSecret(verifierSecret)
  const otp = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const raw = randomBytes(32).toString('hex')
  const sentAt = clk.iso()
  const nowMs = clk.nowMs()
  db.exec('begin immediate')
  try {
    db.prepare('delete from email_tokens where user_id=? and purpose=?').run(userId, 'verify')
    db.prepare('insert into email_tokens(hash,user_id,purpose,expires_at) values(?,?,?,?)')
      .run(sha(raw), userId, 'verify', new Date(nowMs + 30 * 60e3).toISOString())
    db.prepare('insert into verification_codes(user_id,hash,expires_at,attempts,sent_at,verifier_version) values(?,?,?,?,?,1) on conflict(user_id) do update set hash=excluded.hash, expires_at=excluded.expires_at, attempts=0, sent_at=excluded.sent_at, verifier_version=1')
      .run(userId, otpVerifier(secret, userId, otp), new Date(nowMs + ttlMs).toISOString(), 0, sentAt)
    db.exec('commit')
  } catch (error) {
    db.exec('rollback')
    throw error
  }
  return { otp, linkToken: raw, sentAt }
}

export function verificationResendAllowed(db, userId, cooldownMs = 60e3, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const row = db.prepare('select sent_at from verification_codes where user_id=?').get(userId)
  return !row || clk.nowMs() - Date.parse(row.sent_at) >= cooldownMs
}

export function allowVerificationRetry(db, userId) {
  db.prepare('update verification_codes set sent_at=? where user_id=?').run(new Date(0).toISOString(), userId)
}

export function consumeVerificationCode(db, userId, code, verifierSecret = process.env.OTP_VERIFIER_SECRET, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const secret = requireOtpVerifierSecret(verifierSecret)
  const normalized = String(code || '')
  if (!/^\d{6}$/.test(normalized)) return { error: 'invalid-code' }
  db.exec('begin immediate')
  try {
    const row = db.prepare('select hash, expires_at, attempts, verifier_version from verification_codes where user_id=?').get(userId)
    if (!row) { db.exec('rollback'); return { error: 'invalid-or-expired' } }
    if (row.verifier_version !== 1) {
      db.prepare('delete from verification_codes where user_id=?').run(userId)
      db.exec('commit')
      return { error: 'invalid-or-expired' }
    }
    if (new Date(row.expires_at) <= clk.now()) {
      db.prepare('delete from verification_codes where user_id=?').run(userId)
      db.exec('commit')
      return { error: 'invalid-or-expired' }
    }
    if (row.attempts >= 5) { db.exec('rollback'); return { error: 'too-many-attempts' } }
    const storedVerifier = /^[a-f0-9]{64}$/.test(row.hash) ? Buffer.from(row.hash, 'hex') : Buffer.alloc(32)
    const matches = timingSafeEqual(storedVerifier, Buffer.from(otpVerifier(secret, userId, normalized), 'hex'))
    if (!matches) {
      db.prepare('update verification_codes set attempts=attempts+1 where user_id=?').run(userId)
      db.exec('commit')
      return { error: row.attempts + 1 >= 5 ? 'too-many-attempts' : 'invalid-code' }
    }
    db.prepare('delete from verification_codes where user_id=?').run(userId)
    db.prepare('delete from email_tokens where user_id=? and purpose=?').run(userId, 'verify')
    markVerified(db, userId, clk)
    db.exec('commit')
    return { ok: true, userId }
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}

export function createEmailToken(db, userId, purpose, ttlMs, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const raw = randomBytes(32).toString('hex')
  db.prepare('delete from email_tokens where user_id=? and purpose=?').run(userId, purpose)
  db.prepare('insert into email_tokens(hash,user_id,purpose,expires_at) values(?,?,?,?)')
    .run(sha(raw), userId, purpose, new Date(clk.nowMs() + ttlMs).toISOString())
  return raw
}

export function consumeEmailToken(db, raw, purpose, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const h = sha(String(raw || ''))
  db.exec('begin immediate')
  try {
    const row = db.prepare('select user_id, expires_at from email_tokens where hash=? and purpose=?').get(h, purpose)
    if (!row) { db.exec('rollback'); return null }
    db.prepare('delete from email_tokens where hash=? and purpose=?').run(h, purpose)
    db.exec('commit')
    return new Date(row.expires_at) > clk.now() ? row.user_id : null
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}

export function consumeEmailTokenForUser(db, raw, purpose, userId, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const h = sha(String(raw || ''))
  const row = db.prepare('select user_id, expires_at from email_tokens where hash=? and purpose=?').get(h, purpose)
  if (!row || row.user_id !== userId) return null
  db.prepare('delete from email_tokens where hash=? and user_id=? and purpose=?').run(h, userId, purpose)
  return new Date(row.expires_at) > clk.now() ? row.user_id : null
}

export function consumeVerificationLink(db, raw, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const h = sha(String(raw || ''))
  db.exec('begin immediate')
  try {
    const row = db.prepare('select user_id, expires_at from email_tokens where hash=? and purpose=?').get(h, 'verify')
    if (!row || new Date(row.expires_at) <= clk.now()) {
      db.exec('rollback')
      return null
    }
    db.prepare('delete from email_tokens where hash=? and purpose=?').run(h, 'verify')
    db.prepare('delete from verification_codes where user_id=?').run(row.user_id)
    markVerified(db, row.user_id, clk)
    db.exec('commit')
    return row.user_id
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}

export function issueToken(db, userId, sessionTtlSeconds = DEFAULT_SESSION_TTL_SECONDS, { clock = systemClock } = {}) {
  const clk = asClock(clock)
  const ttl = resolveSessionTtlSeconds(sessionTtlSeconds, clk)
  const token = randomBytes(32).toString('hex')
  const createdAt = clk.nowMs()
  db.prepare('insert into tokens(hash,user_id,created_at,expires_at) values(?,?,?,?)')
    .run(sha(token), userId, new Date(createdAt).toISOString(), new Date(createdAt + ttl * 1000).toISOString())
  return token
}

const bearer = (header) => /^Bearer ([a-f0-9]{64})$/.exec(header || '')?.[1]

export function userFromAuth(db, header, nowMsOrClock = systemClock) {
  const nowMs = typeof nowMsOrClock === 'number' ? nowMsOrClock : asClock(nowMsOrClock).nowMs()
  const t = bearer(header)
  if (!t) return null
  const hash = sha(t)
  const row = db.prepare('select u.*, t.expires_at from tokens t join users u on u.id=t.user_id where t.hash=?').get(hash)
  if (!row) return null
  const expiresAt = Date.parse(row.expires_at)
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) {
    db.prepare('delete from tokens where hash=?').run(hash)
    return null
  }
  return toUser(row)
}

export function revoke(db, header) {
  const t = bearer(header)
  if (t) db.prepare('delete from tokens where hash=?').run(sha(t))
}
