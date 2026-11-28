import { userFromAuth } from '../../auth.js'
import {
  abandonCommitment,
  acceptCommitment,
  createRecoveryCommitment,
  extendCommitment,
  getCommitmentOverview,
  recordCompletion,
} from '../../commitments.js'

export const COMMITMENT_MAX_BODY = 8 * 1024
const COMMITMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/

const COMMITMENT_ERROR_STATUS = new Map([
  ['invalid-idempotency-key', 400],
  ['invalid-stage', 400],
  ['invalid-duration', 400],
  ['invalid-time-zone', 400],
  ['invalid-extension', 400],
  ['invalid-history-limit', 400],
  ['invalid-history-cursor', 400],
  ['commitment-not-found', 404],
  ['recovery-source-not-missed', 409],
  ['idempotency-conflict', 409],
  ['active-commitment-exists', 409],
  ['missing-player-save', 409],
  ['invalid-player-save', 409],
  ['locked-gate', 409],
  ['stage-already-complete', 409],
  ['gate-stages-complete', 409],
  ['stage-not-actionable', 409],
  ['commitment-not-active', 409],
  ['extension-window-closed', 409],
  ['deadline-passed', 409],
  ['extension-already-used', 409],
])

const validIdempotencyKey = (key) => typeof key === 'string'
  && IDEMPOTENCY_KEY_PATTERN.test(key)
  && !key.startsWith('system:')

const validCommitmentId = (id) => typeof id === 'string' && COMMITMENT_ID_PATTERN.test(id)

const exactKeys = (object, expectedKeys) => {
  if (!object || typeof object !== 'object' || Array.isArray(object)) return false
  const keys = Object.keys(object)
  return keys.length === expectedKeys.length && expectedKeys.every((key) => keys.includes(key))
}

const publicCommitment = (c) => c && ({
  id: c.id,
  gateId: c.gateId,
  questId: c.questId,
  acceptedAt: c.acceptedAt,
  deadlineAt: c.deadlineAt,
  timeZone: c.timeZone,
  status: c.status,
  completedAt: c.completedAt,
  recoveryForId: c.recoveryForId,
  extensionUsed: c.extensionUsed,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
})

export async function handleCommitmentRoute({
  req,
  res,
  url,
  db,
  clock,
  commitmentRateLimit,
  readJson,
  send,
}) {
  const collectionRoute = url.pathname === '/api/commitments'
  const actionMatch = /^\/api\/commitments\/([^/]+)\/(extend|complete|abandon|recover)$/.exec(url.pathname)
  if (!collectionRoute && !actionMatch) return send(res, 404, { error: 'not-found' })

  const isRead = collectionRoute && req.method === 'GET'
  const allowedMethods = collectionRoute ? ['GET', 'POST'] : ['POST']
  if (!allowedMethods.includes(req.method)) {
    res.setHeader('allow', allowedMethods.join(', '))
    return send(res, 405, { error: 'method-not-allowed' })
  }

  const user = userFromAuth(db, req.headers.authorization, clock)
  if (!user) return send(res, 401, { error: 'unauthorized' })
  if (!user.verifiedAt) return send(res, 403, { error: 'email-not-verified' })

  const retryAt = commitmentRateLimit(isRead, user.userId, req.socket.remoteAddress)
  if (retryAt) {
    res.setHeader('retry-after', String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))))
    return send(res, 429, { error: 'rate-limited' })
  }

  const sendServiceError = (result) => {
    const status = COMMITMENT_ERROR_STATUS.get(result.error)
    if (!status) return send(res, 500, { error: 'server-error' })
    const body = { error: result.error }
    if (result.commitment) body.commitment = publicCommitment(result.commitment)
    return send(res, status, body)
  }
  const sendServiceResult = (result, successStatus) => {
    if (!result || typeof result !== 'object') return send(res, 500, { error: 'server-error' })
    if (result.ok !== true) return sendServiceError(result)
    const body = { ok: true }
    if (result.commitment) body.commitment = publicCommitment(result.commitment)
    if (result.lateReport) body.lateReport = true
    return send(res, successStatus, body)
  }

  if (isRead) {
    const allowedQuery = new Set(['limit', 'cursor'])
    for (const key of url.searchParams.keys()) {
      if (!allowedQuery.has(key)) return send(res, 400, { error: 'invalid-request' })
    }
    if (url.searchParams.getAll('limit').length > 1 || url.searchParams.getAll('cursor').length > 1) {
      return send(res, 400, { error: 'invalid-request' })
    }
    const rawLimit = url.searchParams.get('limit')
    const limit = rawLimit === null ? 50 : Number(rawLimit)
    const cursor = url.searchParams.get('cursor')
    if ((rawLimit !== null && !/^(?:[1-9]|[1-4]\d|50)$/.test(rawLimit))
      || !Number.isInteger(limit)
      || limit < 1
      || limit > 50
      || (cursor !== null && (cursor.length === 0 || cursor.length > 512))) {
      return send(res, 400, { error: 'invalid-request' })
    }
    const overview = getCommitmentOverview(db, { userId: user.userId, limit, cursor }, { clock })
    if (!overview || overview.ok === false) return sendServiceError(overview || {})
    return send(res, 200, {
      active: publicCommitment(overview.active),
      history: overview.history.map((entry) => ({
        commitment: publicCommitment(entry.commitment),
        events: entry.events,
        eventsTruncated: entry.eventsTruncated,
      })),
      nextCursor: overview.nextCursor,
    })
  }

  const contentType = req.headers['content-type'] || ''
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return send(res, 415, { error: 'unsupported-content-type' })
  }
  const body = await readJson(req, COMMITMENT_MAX_BODY)
  const idempotencyKey = req.headers['idempotency-key']
  if (!validIdempotencyKey(idempotencyKey)) return send(res, 400, { error: 'invalid-idempotency-key' })

  const action = collectionRoute ? 'accept' : actionMatch[2]
  let result
  let successStatus = 200
  if (action === 'accept' || action === 'recover') {
    const keys = ['gateId', 'questId', 'durationHours', 'timeZone']
    if (!exactKeys(body, keys)
      || typeof body.gateId !== 'string'
      || typeof body.questId !== 'string'
      || ![24, 48, 72].includes(body.durationHours)
      || typeof body.timeZone !== 'string') {
      return send(res, 400, { error: 'invalid-request' })
    }
    const input = {
      userId: user.userId,
      gateId: body.gateId,
      questId: body.questId,
      durationHours: body.durationHours,
      timeZone: body.timeZone,
      idempotencyKey,
    }
    result = action === 'accept'
      ? acceptCommitment(db, input, { clock })
      : validCommitmentId(actionMatch[1])
        ? createRecoveryCommitment(db, {
          ...input,
          missedCommitmentId: actionMatch[1],
        }, { clock })
        : null
    if (!result) return send(res, 400, { error: 'invalid-commitment-id' })
    successStatus = 201
  } else {
    if (!validCommitmentId(actionMatch[1])) return send(res, 400, { error: 'invalid-commitment-id' })
    const commitmentId = actionMatch[1]
    if (action === 'extend') {
      if (!exactKeys(body, ['extensionHours'])
        || !Number.isInteger(body.extensionHours)
        || body.extensionHours < 1
        || body.extensionHours > 24) {
        return send(res, 400, { error: 'invalid-request' })
      }
      result = extendCommitment(db, {
        userId: user.userId,
        commitmentId,
        extensionHours: body.extensionHours,
        idempotencyKey,
      }, { clock })
    } else {
      if (!exactKeys(body, [])) return send(res, 400, { error: 'invalid-request' })
      const input = { userId: user.userId, commitmentId, idempotencyKey }
      result = action === 'complete'
        ? recordCompletion(db, input, { clock })
        : abandonCommitment(db, input, { clock })
    }
  }
  return sendServiceResult(result, successStatus)
}
