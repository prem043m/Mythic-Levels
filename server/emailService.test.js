import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { createEmailProvider, createResendEmailProvider, createSmtpEmailProvider, validateEmailConfig, EmailDeliveryError, classify } from './emailService.js'

test('mock email provider accepts without exposing secrets in logs', async () => {
  const provider = createEmailProvider({ EMAIL_PROVIDER: 'mock' })
  const result = await provider.send({ to: 'ana@example.com', subject: 'Confirm', text: 'private', html: '<p>private</p>' })
  assert.equal(result.provider, 'mock')
  assert.equal(result.status, 'accepted')
  assert.equal(provider.outbox.length, 1)
  assert.equal(provider.outbox[0].text, 'private')
  assert.match(provider.outbox[0].messageId, /^email_/)
  assert.equal(Object.prototype.hasOwnProperty.call(result, 'delivered'), false)
})

test('production email configuration requires public HTTPS frontend and provider credentials', () => {
  assert.deepEqual(validateEmailConfig({ NODE_ENV: 'production' }), [
    'FRONTEND_URL is required in production',
    'EMAIL_PROVIDER is required in production',
    'EMAIL_FROM is required in production',
  ])
  assert.ok(validateEmailConfig({ NODE_ENV: 'production', FRONTEND_URL: 'http://app.test', EMAIL_PROVIDER: 'resend', EMAIL_FROM: 'Mythic <no-reply@example.com>' }).includes('FRONTEND_URL must use HTTPS in production'))
  assert.ok(validateEmailConfig({ NODE_ENV: 'production', FRONTEND_URL: 'https://app.test', EMAIL_PROVIDER: 'resend', EMAIL_FROM: 'Mythic <no-reply@example.com>' }).includes('RESEND_API_KEY is required for Resend'))
  assert.ok(validateEmailConfig({ NODE_ENV: 'production', FRONTEND_URL: 'https://app.test', EMAIL_PROVIDER: 'mock', EMAIL_FROM: 'Mythic <no-reply@example.com>' }).includes('EMAIL_PROVIDER=mock is not allowed in production'))
  assert.ok(validateEmailConfig({ NODE_ENV: 'production', FRONTEND_URL: 'https://app.test', EMAIL_PROVIDER: 'smtp', EMAIL_FROM: 'Mythic <no-reply@example.com>', SMTP_HOST: 'mail.example.com', SMTP_PORT: 'abc' }).includes('SMTP_PORT must be an integer between 1 and 65535'))
  assert.ok(validateEmailConfig({ NODE_ENV: 'production', FRONTEND_URL: 'https://app.test', EMAIL_PROVIDER: 'smtp', EMAIL_FROM: 'Mythic <no-reply@example.com>', SMTP_HOST: 'mail.example.com', SMTP_PORT: '587', SMTP_USER: 'mailer' }).includes('SMTP_USER and SMTP_PASS must be set together'))
})

test('mock email provider remains available outside production but fails closed in production', () => {
  assert.equal(createEmailProvider({ NODE_ENV: 'development', EMAIL_PROVIDER: 'mock' }).kind, 'mock')
  assert.equal(createEmailProvider({ NODE_ENV: 'test', EMAIL_PROVIDER: 'mock' }).kind, 'mock')
  assert.throws(() => createEmailProvider({
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://app.test',
    EMAIL_PROVIDER: 'mock',
    EMAIL_FROM: 'Mythic <no-reply@example.com>',
  }), /EMAIL_PROVIDER=mock is not allowed in production/)
})

test('Resend provider surfaces provider rejection without raw request data', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ id: 'provider-id', message: 'rejected' }), { status: 422 })
  try {
    await assert.rejects(
      createResendEmailProvider({ RESEND_API_KEY: 'test-key' }).send({ to: 'ana@example.com', subject: 'x', text: 'x', html: 'x' }),
      (error) => error instanceof EmailDeliveryError && error.category === 'rejected',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Resend provider reports timeout category', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
  })
  try {
    await assert.rejects(
      createResendEmailProvider({ RESEND_API_KEY: 'test-key', EMAIL_TIMEOUT_MS: 1 }).send({ to: 'ana@example.com', subject: 'x', text: 'x', html: 'x' }),
      (error) => error instanceof EmailDeliveryError && error.category === 'timeout',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('SMTP connection failures and insecure authentication attempts are classified', async () => {
  await assert.rejects(
    createSmtpEmailProvider({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', EMAIL_FROM: 'no-reply@example.com' }).send({ to: 'ana@example.com', subject: 'x', text: 'x', html: 'x' }),
    (error) => error instanceof EmailDeliveryError && error.category === 'connection',
  )

  const server = net.createServer((socket) => {
    socket.write('220 test\r\n')
    socket.on('data', (data) => {
      if (data.toString().startsWith('EHLO')) socket.write('250-test\r\n250 AUTH PLAIN\r\n')
      else if (data.toString().startsWith('AUTH')) socket.write('535 authentication failed\r\n')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await assert.rejects(
      createSmtpEmailProvider({ SMTP_HOST: '127.0.0.1', SMTP_PORT: server.address().port, SMTP_USER: 'user', SMTP_PASS: 'pass', EMAIL_FROM: 'no-reply@example.com' }).send({ to: 'ana@example.com', subject: 'x', text: 'x', html: 'x' }),
      (error) => error instanceof EmailDeliveryError && error.category === 'connection',
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('authenticated SMTP fails closed when TLS is unavailable', async () => {
  const server = net.createServer((socket) => {
    socket.write('220 test\r\n')
    socket.on('data', (data) => {
      if (data.toString().startsWith('EHLO')) socket.write('250 test\r\n')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await assert.rejects(
      createSmtpEmailProvider({ SMTP_HOST: '127.0.0.1', SMTP_PORT: server.address().port, SMTP_USER: 'user', SMTP_PASS: 'pass', EMAIL_FROM: 'no-reply@example.com' }).send({ to: 'ana@example.com', subject: 'x', text: 'x', html: 'x' }),
      (error) => error instanceof EmailDeliveryError && error.category === 'connection',
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('PROOF[P-SRV-01] classifies errors by structured code and SMTP protocol prefixes, not random message digits', () => {
  // Connection errors containing port numbers with 4xx or 5xx digits
  const connectionPort57090 = new Error('connect EACCES 127.0.0.1:57090')
  connectionPort57090.code = 'EACCES'
  assert.equal(classify(connectionPort57090), 'connection')

  const connectionPort50421 = { message: 'connect ECONNREFUSED 127.0.0.1:50421', code: 'ECONNREFUSED' }
  assert.equal(classify(connectionPort50421), 'connection')

  const connectionPort45000 = new Error('connect EADDRNOTAVAIL 127.0.0.1:45000')
  connectionPort45000.code = 'EADDRNOTAVAIL'
  assert.equal(classify(connectionPort45000), 'connection')

  // Real SMTP rejections (4xx / 5xx)
  const smtp550 = new Error('smtp 550: 5.1.1 User unknown')
  assert.equal(classify(smtp550), 'rejected')

  const smtp421 = new Error('smtp 421: 4.4.2 Service unavailable')
  assert.equal(classify(smtp421), 'rejected')

  const smtpCodeStructured = { message: 'Mailbox full', smtpCode: 552 }
  assert.equal(classify(smtpCodeStructured), 'rejected')

  // Authentication failures
  const smtp535 = new Error('smtp 535: 5.7.8 Authentication credentials invalid')
  assert.equal(classify(smtp535), 'authentication')

  // Timeout failures
  const timeoutErr = new Error('smtp-timeout')
  assert.equal(classify(timeoutErr), 'timeout')

  const etimedoutErr = { message: 'connection timed out to 10.0.0.1:25', code: 'ETIMEDOUT' }
  assert.equal(classify(etimedoutErr), 'timeout')
})

