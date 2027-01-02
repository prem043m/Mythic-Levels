import crypto from 'node:crypto'
import {
  registerUser,
  verifyUser,
  issueToken,
  userFromAuth,
  revoke,
  createEmailToken,
  consumeEmailToken,
  consumeVerificationLink,
  consumeVerificationCode,
  verificationResendAllowed,
  allowVerificationRetry,
  createVerificationChallenge,
  markVerified,
  setPassword,
  setEmail,
  findByEmail,
  getUser,
  validPassword,
} from '../../auth.js'
import { EmailDeliveryError } from '../../emailService.js'
import * as tpl from '../../emailTemplates.js'
import { notifyAdminEvent } from '../adminNotify/service.js'
import { asClock } from '../../platform/clock.js'

const STATUS = { 'invalid-credentials': 401, 'username-taken': 409, 'email-taken': 409 }

export async function handleAuthRoute({
  req,
  res,
  route,
  db,
  clock,
  sessionTtlSeconds,
  otpVerifierSecret,
  appUrl,
  delivery,
  env = process.env,
  limited,
  readJson,
  send,
}) {
  const link = (page, token) => `${appUrl.replace(/\/$/, '')}/#/${page}?token=${token}`
  const mail = async (to, msg) => delivery.send({ to, ...msg })
  const deliveryInfo = (r = {}) => ({
    provider: r.provider || delivery.kind || 'unknown',
    status: r.status || 'accepted',
    messageId: r.messageId || null,
  })
  const sendVerification = (u) => {
    const challenge = createVerificationChallenge(db, u.userId, undefined, otpVerifierSecret, { clock })
    const verificationLink = link('verify', challenge.linkToken)
    return mail(u.email, tpl.verifyEmail({ name: u.username, link: verificationLink, otp: challenge.otp }))
  }
  const me = (u) => ({ username: u.username, email: u.email, verified: Boolean(u.verifiedAt) })

  const publicAuth = [
    'POST /api/auth/register',
    'POST /api/auth/login',
    'POST /api/auth/google',
    'POST /api/auth/verify',
    'POST /api/auth/forgot',
    'POST /api/auth/reset',
  ]

  if (publicAuth.includes(route)) {
    if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
    const body = await readJson(req)
    if (route.endsWith('/google')) {
      const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim()
      if (!clientId) return send(res, 503, { error: 'google-auth-not-configured' })
      const idToken = typeof body?.idToken === 'string' ? body.idToken.trim() : ''
      if (!idToken) return send(res, 400, { error: 'invalid-google-token' })
      let tokenInfo
      try {
        const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`)
        if (!resp.ok) return send(res, 401, { error: 'invalid-google-token' })
        tokenInfo = await resp.json()
      } catch {
        return send(res, 502, { error: 'google-verification-unavailable' })
      }
      const emailVerified = tokenInfo?.email_verified === true || tokenInfo?.email_verified === 'true'
      if (tokenInfo?.aud !== clientId || !emailVerified || !tokenInfo?.email) {
        return send(res, 401, { error: 'invalid-google-token' })
      }
      let user = findByEmail(db, tokenInfo.email)
      let createdNew = false
      if (!user) {
        const base = String(tokenInfo.email).split('@')[0].toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 20) || 'seeker'
        const padded = base.length >= 3 ? base : `${base}000`.slice(0, 3)
        let candidate = padded
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const created = registerUser(db, candidate, crypto.randomBytes(24).toString('hex'), tokenInfo.email, { clock })
          if (!created.error) {
            user = created
            createdNew = true
            break
          }
          if (created.error === 'username-taken') {
            candidate = `${padded.slice(0, 24)}_${crypto.randomBytes(3).toString('hex')}`
            continue
          }
          return send(res, STATUS[created.error] || 400, { error: created.error })
        }
        if (!user) return send(res, 409, { error: 'username-taken' })
      }
      const clk = asClock(clock)
      const wasVerified = Boolean(user.verifiedAt)
      if (!wasVerified) markVerified(db, user.userId, clk)
      const verifiedUser = { ...user, verifiedAt: user.verifiedAt || clk.iso() }
      if (createdNew) {
        await notifyAdminEvent({
          db,
          delivery,
          eventId: `account.registered:${verifiedUser.userId}`,
          kind: 'account.registered',
          userId: verifiedUser.userId,
          clock,
          env,
        })
      }
      if (!wasVerified) {
        await notifyAdminEvent({
          db,
          delivery,
          eventId: `account.verified:${verifiedUser.userId}`,
          kind: 'account.verified',
          userId: verifiedUser.userId,
          clock,
          env,
        })
      }
      return send(res, 200, {
        token: issueToken(db, verifiedUser.userId, sessionTtlSeconds, { clock }),
        ...me(verifiedUser),
        user: { ...me(verifiedUser), emailVerified: true },
      })
    }
    if (route.endsWith('/register') || route.endsWith('/login')) {
      const r = route.endsWith('/register')
        ? registerUser(db, body.username, body.password, body.email, { clock })
        : verifyUser(db, body.username, body.password)
      if (r.error) return send(res, STATUS[r.error] || 400, { error: r.error })
      if (route.endsWith('/register')) {
        await notifyAdminEvent({
          db,
          delivery,
          eventId: `account.registered:${r.userId}`,
          kind: 'account.registered',
          userId: r.userId,
          clock,
          env,
        })
        let emailDelivery
        try {
          emailDelivery = await sendVerification(r)
        } catch (error) {
          allowVerificationRetry(db, r.userId)
          const category = error instanceof EmailDeliveryError ? error.category : 'unknown'
          return send(res, 503, { error: 'email-delivery-failed', category })
        }
        return send(res, 200, {
          token: issueToken(db, r.userId, sessionTtlSeconds, { clock }),
          ...me(r),
          emailDelivery: deliveryInfo(emailDelivery),
        })
      }
      return send(res, 200, { token: issueToken(db, r.userId, sessionTtlSeconds, { clock }), ...me(r) })
    }
    if (route.endsWith('/forgot')) {
      const u = findByEmail(db, body.email)
      if (u) {
        try {
          await mail(
            u.email,
            tpl.resetEmail({ name: u.username, link: link('reset', createEmailToken(db, u.userId, 'reset', 3600e3, { clock })) }),
          )
        } catch {
          /* preserve non-enumeration */
        }
      }
      return send(res, 200, { ok: true })
    }
    if (route.endsWith('/verify')) {
      const uid = consumeVerificationLink(db, body.token, { clock })
      if (!uid) return send(res, 400, { error: 'invalid-or-expired' })
      await notifyAdminEvent({
        db,
        delivery,
        eventId: `account.verified:${uid}`,
        kind: 'account.verified',
        userId: uid,
        clock,
        env,
      })
      return send(res, 200, { ok: true, verified: true })
    }
    if (!validPassword(body.password)) return send(res, 400, { error: 'weak-password' })
    const uid = consumeEmailToken(db, body.token, 'reset', { clock })
    if (!uid) return send(res, 400, { error: 'invalid-or-expired' })
    setPassword(db, uid, body.password)
    markVerified(db, uid, clock)
    const u = getUser(db, uid)
    if (u?.email) {
      try {
        await mail(u.email, tpl.passwordChangedEmail({ name: u.username }))
      } catch {
        /* password reset already succeeded */
      }
    }
    return send(res, 200, { ok: true })
  }

  // Protected auth routes:
  const protectedAuthRoutes = [
    'POST /api/auth/logout',
    'GET /api/me',
    'POST /api/auth/verify-otp',
    'POST /api/auth/resend',
    'POST /api/auth/email',
  ]
  if (protectedAuthRoutes.includes(route)) {
    const user = userFromAuth(db, req.headers.authorization, clock)
    if (!user) return send(res, 401, { error: 'unauthorized' })

    if (route === 'POST /api/auth/logout') {
      revoke(db, req.headers.authorization)
      return send(res, 200, { ok: true })
    }
    if (route === 'GET /api/me') return send(res, 200, me(user))
    if (route === 'POST /api/auth/verify-otp') {
      if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
      const result = consumeVerificationCode(db, user.userId, (await readJson(req)).code, otpVerifierSecret, { clock })
      if (!result.ok) return send(res, result.error === 'too-many-attempts' ? 429 : 400, { error: result.error })
      await notifyAdminEvent({
        db,
        delivery,
        eventId: `account.verified:${user.userId}`,
        kind: 'account.verified',
        userId: user.userId,
        clock,
        env,
      })
      return send(res, 200, { ok: true, verified: true })
    }
    if (route === 'POST /api/auth/resend') {
      if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
      if (!user.email) return send(res, 400, { error: 'bad-email' })
      if (user.verifiedAt) return send(res, 200, { ok: true, alreadyVerified: true })
      if (!verificationResendAllowed(db, user.userId, undefined, { clock })) return send(res, 429, { error: 'resend-cooldown' })
      let emailDelivery
      try {
        emailDelivery = await sendVerification(user)
      } catch (error) {
        allowVerificationRetry(db, user.userId)
        const category = error instanceof EmailDeliveryError ? error.category : 'unknown'
        return send(res, 503, { error: 'email-delivery-failed', category })
      }
      return send(res, 200, { ok: true, emailDelivery: deliveryInfo(emailDelivery) })
    }
    if (route === 'POST /api/auth/email') {
      if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'too-many-attempts' })
      const r = setEmail(db, user.userId, (await readJson(req)).email)
      if (r.error) return send(res, STATUS[r.error] || 400, { error: r.error })
      try {
        await sendVerification({ ...user, email: r.email })
      } catch (error) {
        allowVerificationRetry(db, user.userId)
        const category = error instanceof EmailDeliveryError ? error.category : 'unknown'
        return send(res, 503, { error: 'email-delivery-failed', category })
      }
      return send(res, 200, { ok: true, email: r.email, verified: false })
    }
  }

  return false
}
