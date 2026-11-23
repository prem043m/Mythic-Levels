import { randomUUID } from 'node:crypto'
import { buildMessage, smtpSend } from './mailer.js'

export class EmailDeliveryError extends Error {
  constructor(category, message, cause) {
    super(message)
    this.name = 'EmailDeliveryError'
    this.category = category
    this.cause = cause
  }
}

const timestamp = () => new Date().toISOString()
const result = (provider, status, messageId, category = null) => ({
  provider, status, messageId: messageId || null, requestedAt: timestamp(), category,
})
const hasValue = (value) => typeof value === 'string' && value.trim().length > 0

export function validateEmailConfig(env = process.env) {
  const production = env.NODE_ENV === 'production'
  const provider = String(env.EMAIL_PROVIDER || '').trim().toLowerCase()
  const frontend = String(env.FRONTEND_URL || '').trim()
  const errors = []
  if (production && !frontend) errors.push('FRONTEND_URL is required in production')
  if (frontend) {
    try {
      const url = new URL(frontend)
      if (production && url.protocol !== 'https:') errors.push('FRONTEND_URL must use HTTPS in production')
    } catch { errors.push('FRONTEND_URL must be a valid URL') }
  }
  if (production && !provider) errors.push('EMAIL_PROVIDER is required in production')
  if (production && provider === 'mock') errors.push('EMAIL_PROVIDER=mock is not allowed in production')
  if (production && !hasValue(env.EMAIL_FROM)) errors.push('EMAIL_FROM is required in production')
  if (provider === 'smtp' && (!hasValue(env.SMTP_HOST) || !hasValue(String(env.SMTP_PORT || '')))) errors.push('SMTP_HOST and SMTP_PORT are required for SMTP')
  if (provider === 'smtp' && hasValue(String(env.SMTP_PORT || ''))
    && (!/^\d+$/.test(String(env.SMTP_PORT)) || Number(env.SMTP_PORT) < 1 || Number(env.SMTP_PORT) > 65535)) {
    errors.push('SMTP_PORT must be an integer between 1 and 65535')
  }
  if (provider === 'smtp' && hasValue(env.SMTP_USER) !== hasValue(env.SMTP_PASS)) errors.push('SMTP_USER and SMTP_PASS must be set together')
  if (provider === 'resend' && !hasValue(env.RESEND_API_KEY)) errors.push('RESEND_API_KEY is required for Resend')
  if (provider && !['mock', 'smtp', 'resend'].includes(provider)) errors.push(`Unsupported EMAIL_PROVIDER: ${provider}`)
  return errors
}

export function assertEmailConfig(env = process.env) {
  const errors = validateEmailConfig(env)
  if (errors.length) throw new Error(`Invalid email configuration: ${errors.join('; ')}`)
}

function messageId() { return `email_${randomUUID()}` }

export function createMockEmailProvider() {
  const outbox = []
  return {
    kind: 'mock',
    outbox,
    async send(message) {
      const id = messageId()
      outbox.push({ ...message, messageId: id })
      return result('mock', 'accepted', id)
    },
  }
}

export function classify(error) {
  const code = error?.code || error?.status || error?.smtpCode
  const message = String(error?.message || error || '')

  if (code === 'ETIMEDOUT' || /timeout|timed out|smtp-timeout/i.test(message)) return 'timeout'
  if (code === 535 || /\bsmtp\s+535\b/i.test(message) || /authentication failed|auth failed/i.test(message)) return 'authentication'

  // Network / OS level connection failures
  if (
    ['ECONNREFUSED', 'EACCES', 'ENOTFOUND', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL', 'EPIPE'].includes(code)
    || /connect\s+(?:EACCES|ECONNREFUSED|ENOTFOUND|ETIMEDOUT)|smtp-closed|smtp-tls-required|getaddrinfo/i.test(message)
  ) {
    return 'connection'
  }

  // Real SMTP protocol rejections (4xx or 5xx, or explicitly rejected)
  if (
    (typeof code === 'number' && code >= 400 && code < 600)
    || /\bsmtp\s+[45]\d\d\b/i.test(message)
    || /\breject(?:ed|ion)?\b/i.test(message)
  ) {
    return 'rejected'
  }

  return 'connection'
}

export function createSmtpEmailProvider(env = process.env) {
  const port = Number(env.SMTP_PORT) || 587
  const cfg = { host: env.SMTP_HOST, port, secure: env.SMTP_SECURE === 'true' || port === 465, user: env.SMTP_USER, pass: env.SMTP_PASS }
  return {
    kind: 'smtp',
    async send(message) {
      const id = messageId()
      try {
        await smtpSend(cfg, { from: env.EMAIL_FROM || env.MAIL_FROM, to: message.to, message: buildMessage({ from: env.EMAIL_FROM || env.MAIL_FROM, ...message }) })
        return result('smtp', 'accepted', id)
      } catch (error) {
        throw new EmailDeliveryError(classify(error), 'SMTP delivery request failed', error)
      }
    },
  }
}

export function createResendEmailProvider(env = process.env) {
  return {
    kind: 'resend',
    async send(message) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), Number(env.EMAIL_TIMEOUT_MS) || 10_000)
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ from: env.EMAIL_FROM, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
          signal: controller.signal,
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new EmailDeliveryError(response.status >= 500 ? 'provider' : 'rejected', 'Email provider rejected the request', body)
        return result('resend', 'accepted', body.id)
      } catch (error) {
        if (error instanceof EmailDeliveryError) throw error
        throw new EmailDeliveryError(error?.name === 'AbortError' ? 'timeout' : 'connection', 'Email provider request failed', error)
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

export function createEmailProvider(env = process.env) {
  const provider = String(env.EMAIL_PROVIDER || '').trim().toLowerCase()
  if (env.NODE_ENV === 'production') assertEmailConfig(env)
  if (provider === 'mock') return createMockEmailProvider()
  if (provider === 'smtp') return createSmtpEmailProvider(env)
  if (provider === 'resend') return createResendEmailProvider(env)
  return createMockEmailProvider()
}
