import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, setAuth } from '@/services/api/client'

const commitmentId = '123e4567-e89b-12d3-a456-426614174000'
const stagePayload = {
  gateId: 'beast-01',
  questId: 'beast-01-day-1',
  durationHours: 24,
  timeZone: 'America/New_York',
}

function response(status, data, headers = {}) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  )
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    headers: { get: (name) => normalizedHeaders.get(name.toLowerCase()) ?? null },
  }
}

beforeEach(() => {
  window.localStorage.clear()
  setAuth({ token: 'test-token', username: 'test-user' })
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('commitment API client', () => {
  it.each([
    ['accept', () => api.acceptCommitment(stagePayload, 'accept-key'), '/api/commitments', stagePayload],
    ['extend', () => api.extendCommitment(commitmentId, { extensionHours: 12 }, 'extend-key'), `/api/commitments/${commitmentId}/extend`, { extensionHours: 12 }],
    ['complete', () => api.completeCommitment(commitmentId, 'complete-key'), `/api/commitments/${commitmentId}/complete`, {}],
    ['abandon', () => api.abandonCommitment(commitmentId, 'abandon-key'), `/api/commitments/${commitmentId}/abandon`, {}],
    ['recover', () => api.recoverCommitment(commitmentId, stagePayload, 'recover-key'), `/api/commitments/${commitmentId}/recover`, stagePayload],
  ])('sends the correct authenticated POST for %s', async (_name, invoke, path, body) => {
    fetch.mockResolvedValue(response(200, { ok: true, commitment: { id: commitmentId } }))

    await invoke()

    expect(fetch).toHaveBeenCalledOnce()
    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe(path)
    expect(options.method).toBe('POST')
    expect(options.headers).toMatchObject({
      'content-type': 'application/json',
      authorization: 'Bearer test-token',
      'Idempotency-Key': expect.any(String),
    })
    expect(JSON.parse(options.body)).toEqual(body)
  })

  it.each([
    ['accept', () => api.acceptCommitment(stagePayload, 'accept-key'), 201],
    ['extend', () => api.extendCommitment(commitmentId, { extensionHours: 12 }, 'extend-key'), 200],
    ['complete', () => api.completeCommitment(commitmentId, 'complete-key'), 200],
    ['abandon', () => api.abandonCommitment(commitmentId, 'abandon-key'), 200],
    ['recover', () => api.recoverCommitment(commitmentId, stagePayload, 'recover-key'), 201],
  ])('exposes the HTTP success status for %s', async (_name, invoke, status) => {
    fetch.mockResolvedValue(response(status, { ok: true, commitment: { id: commitmentId } }))

    await expect(invoke()).resolves.toMatchObject({
      ok: true,
      status,
      commitment: { id: commitmentId },
    })
  })

  it('sends overview pagination parameters without an idempotency key', async () => {
    const overview = {
      active: null,
      history: [],
      nextCursor: null,
    }
    fetch.mockResolvedValue(response(200, overview))

    await expect(api.getCommitmentOverview({ limit: 7, cursor: 'abc_123' })).resolves.toMatchObject({
      ...overview,
      ok: true,
      status: 200,
    })

    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe('/api/commitments?limit=7&cursor=abc_123')
    expect(options.method).toBe('GET')
    expect(options.body).toBeUndefined()
    expect(options.headers.authorization).toBe('Bearer test-token')
    expect(options.headers).not.toHaveProperty('Idempotency-Key')
  })

  it('omits default pagination parameters', async () => {
    fetch.mockResolvedValue(response(200, { active: null, history: [], nextCursor: null }))

    await api.getCommitmentOverview()

    expect(fetch.mock.calls[0][0]).toBe('/api/commitments')
  })

  it.each([
    [400, 'invalid-request'],
    [401, 'unauthorized'],
    [403, 'email-not-verified'],
    [404, 'commitment-not-found'],
    [409, 'idempotency-conflict'],
    [413, 'too-large'],
    [415, 'unsupported-content-type'],
    [429, 'rate-limited'],
    [500, 'server-error'],
  ])('preserves the API error and HTTP status for %i responses', async (status, error) => {
    fetch.mockResolvedValue(response(status, { error }))

    await expect(api.getCommitmentOverview()).resolves.toMatchObject({
      ok: false,
      status,
      error,
    })
  })

  it('exposes Retry-After when the server provides it', async () => {
    fetch.mockResolvedValue(response(429, { error: 'rate-limited' }, { 'Retry-After': '37' }))

    await expect(api.getCommitmentOverview()).resolves.toMatchObject({
      ok: false,
      status: 429,
      error: 'rate-limited',
      retryAfter: '37',
    })
  })

  it('maps network failures to the existing offline result and does not retry', async () => {
    fetch.mockRejectedValue(new TypeError('Network unavailable'))

    await expect(api.acceptCommitment(stagePayload, 'offline-key')).resolves.toEqual({
      ok: false,
      error: 'offline',
    })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('preserves unrelated API behavior without adding commitment metadata or headers', async () => {
    fetch.mockResolvedValue(response(200, { username: 'test-user' }))

    await expect(api.me()).resolves.toEqual({ ok: true, username: 'test-user' })

    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe('/api/me')
    expect(options.method).toBe('GET')
    expect(options.headers.authorization).toBe('Bearer test-token')
    expect(options.headers).not.toHaveProperty('Idempotency-Key')
  })

  it('keeps unrelated POST requests on their existing JSON contract', async () => {
    fetch.mockResolvedValue(response(200, { token: 'new-token', username: 'test-user' }))

    await expect(api.auth('login', 'test-user', 'password', undefined)).resolves.toEqual({
      ok: true,
      token: 'new-token',
      username: 'test-user',
    })

    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe('/api/auth/login')
    expect(options.method).toBe('POST')
    expect(options.headers['content-type']).toBe('application/json')
    expect(options.headers).not.toHaveProperty('Idempotency-Key')
    expect(options).toMatchObject({
      body: JSON.stringify({ username: 'test-user', password: 'password' }),
    })
  })

  it('rejects invalid required arguments before making a request', () => {
    expect(() => api.acceptCommitment(stagePayload, 'system:reserved')).toThrow(TypeError)
    expect(() => api.acceptCommitment({ ...stagePayload, userId: 7 }, 'key')).toThrow(TypeError)
    expect(() => api.extendCommitment('not-a-uuid', { extensionHours: 4 }, 'key')).toThrow(TypeError)
    expect(() => api.extendCommitment(commitmentId, { extensionHours: 25 }, 'key')).toThrow(TypeError)
    expect(() => api.recoverCommitment(commitmentId, stagePayload, '')).toThrow(TypeError)
    expect(() => api.getCommitmentOverview({ limit: 51 })).toThrow(TypeError)
    expect(fetch).not.toHaveBeenCalled()
  })
})
