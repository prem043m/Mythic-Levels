import crypto from 'node:crypto'

export const toEnvelopeCode = (code) => String(code || 'UNKNOWN').toUpperCase().replace(/[^A-Z0-9]+/g, '_')

export const neutralErrorMessage = (code) => ({
  unauthorized: 'Please sign in to continue.',
  forbidden: 'You do not have access to this action.',
  'rate-limited': 'Too many requests. Please wait a moment and try again.',
  'too-many-attempts': 'Too many attempts. Please wait a moment and try again.',
  'invalid-request': 'Please check your input and try again.',
  'server-error': 'Something went wrong on the server.',
}[code] || 'The request could not be completed.')

export function send(res, status, body) {
  const requestId = res._requestId || crypto.randomUUID()
  const existingRetryAfter = res.getHeader?.('retry-after')
  const headers = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-request-id': requestId,
  }

  if (existingRetryAfter) {
    headers['retry-after'] = String(existingRetryAfter)
  } else if (status === 429) {
    headers['retry-after'] = '60'
  }

  if (status >= 400 && body && typeof body === 'object') {
    if (typeof body.error === 'string') {
      headers['x-error-code'] = toEnvelopeCode(body.error)
      headers['x-error-message'] = neutralErrorMessage(body.error)
    } else if (body.error && typeof body.error === 'object') {
      const code = body.error.code || 'ERROR'
      headers['x-error-code'] = toEnvelopeCode(code)
      headers['x-error-message'] = body.error.message || neutralErrorMessage(code)
      if (!body.error.requestId) {
        body.error.requestId = requestId
      }
    }
  }

  res.writeHead(status, headers)
  res.end(JSON.stringify(body))
}
