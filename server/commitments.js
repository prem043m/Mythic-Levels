import { createHash, randomUUID } from 'node:crypto'
import { getQuest } from '@/data/catalog'

const ACCEPTANCE_HOURS = new Set([24, 48, 72])
const MAX_HISTORY_PAGE_SIZE = 50
const MAX_EVENT_SUMMARIES = 20
const EVENT_TYPES = new Set([
  'ACCEPTED',
  'EXTENDED',
  'COMPLETED_ON_TIME',
  'COMPLETED_LATE',
  'MISSED',
  'LATE_REPORT_RECEIVED',
  'ABANDONED',
  'RECOVERY_ACCEPTED',
])

function transaction(db, callback) {
  db.exec('begin immediate')
  try {
    const result = callback()
    db.exec('commit')
    return result
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}

function canonicalJson(value) {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return `\u0000non-finite-number:${String(value)}\u0000`
  }
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

function hashPayload(operation, payload) {
  return createHash('sha256').update(canonicalJson({ operation, payload })).digest('hex')
}

function validUserId(userId) {
  return Number.isSafeInteger(userId) && userId > 0
}

function validIdempotencyKey(key) {
  return typeof key === 'string'
    && key.length >= 1
    && key.length <= 128
    && !key.startsWith('system:')
    && /^[A-Za-z0-9._:-]+$/.test(key)
}

function canonicalTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.length > 100) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

function currentTime(clock) {
  const value = clock()
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new TypeError('clock must return a valid Date')
  }
  return value
}

function rowToCommitment(row) {
  if (!row) return null
  return {
    id: row.id,
    userId: row.user_id,
    gateId: row.gate_id,
    questId: row.quest_id,
    acceptedAt: row.accepted_at,
    deadlineAt: row.deadline_at,
    timeZone: row.time_zone,
    status: row.status,
    completedAt: row.completed_at,
    recoveryForId: row.recovery_for_id,
    extensionUsed: Boolean(row.extension_used),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function findOwnedCommitment(db, userId, commitmentId) {
  return db.prepare('select * from commitments where id=? and user_id=?').get(commitmentId, userId) || null
}

function insertEvent(db, { commitmentId, userId, eventType, recordedAt, idempotencyKey = null, metadata = {} }) {
  if (!EVENT_TYPES.has(eventType)) throw new TypeError('unsupported commitment event type')
  const metadataJson = JSON.stringify(metadata)
  if (metadataJson.length > 2048) throw new RangeError('commitment event metadata is too large')
  db.prepare(`
    insert into commitment_events(id, commitment_id, user_id, event_type, recorded_at, idempotency_key, metadata_json)
    values(?,?,?,?,?,?,?)
  `).run(randomUUID(), commitmentId, userId, eventType, recordedAt, idempotencyKey, metadataJson)
}

function requestInTransaction(db, {
  userId,
  idempotencyKey,
  operation,
  payload,
  clock,
}, work) {
  const requestHash = hashPayload(operation, payload)
  const existing = db.prepare(`
    select operation, request_hash, response_json
    from commitment_requests where user_id=? and idempotency_key=?
  `).get(userId, idempotencyKey)
  if (existing) {
    if (existing.operation !== operation || existing.request_hash !== requestHash) {
      return { ok: false, error: 'idempotency-conflict' }
    }
    return JSON.parse(existing.response_json)
  }

  const now = currentTime(clock).toISOString()
  const result = work(now)
  const commitmentId = result.commitment?.id || result.commitmentId || null
  const responseJson = JSON.stringify(result)
  if (responseJson.length > 4096) throw new RangeError('commitment response is too large')
  db.prepare(`
    insert into commitment_requests(user_id, idempotency_key, operation, request_hash, response_json, commitment_id, created_at)
    values(?,?,?,?,?,?,?)
  `).run(userId, idempotencyKey, operation, requestHash, responseJson, commitmentId, now)
  return result
}

function runRequest(db, input, work) {
  if (!validUserId(input.userId)) return { ok: false, error: 'invalid-user-id' }
  if (!validIdempotencyKey(input.idempotencyKey)) return { ok: false, error: 'invalid-idempotency-key' }
  return transaction(db, () => requestInTransaction(db, input, work))
}

function eligibleStage(db, userId, gateId, questId) {
  const found = getQuest(gateId, questId)
  if (!found || found.kind !== 'day') return { error: 'invalid-stage' }

  const saved = db.prepare('select state from saves where user_id=?').get(userId)
  if (!saved) return { error: 'missing-player-save' }

  let state
  try {
    state = JSON.parse(saved.state)
  } catch (error) {
    if (error instanceof SyntaxError) return { error: 'invalid-player-save' }
    throw error
  }
  const gateRecord = state?.progress?.gates?.[gateId]
  if (gateRecord?.unlocked !== true) return { error: 'locked-gate' }

  if (gateRecord.days?.[found.quest.day]?.completedAt) return { error: 'stage-already-complete' }
  const nextStage = found.gate.days.find((day) => !gateRecord.days?.[day.day]?.completedAt)
  if (!nextStage) return { error: 'gate-stages-complete' }
  if (nextStage.id !== questId) return { error: 'stage-not-actionable' }
  return { found }
}

function readActiveCommitment(db, userId) {
  return db.prepare("select * from commitments where user_id=? and status='ACTIVE'").get(userId) || null
}

function encodeHistoryCursor(row) {
  return Buffer.from(JSON.stringify({
    version: 1,
    acceptedAt: row.accepted_at,
    id: row.id,
  })).toString('base64url')
}

function decodeHistoryCursor(cursor) {
  if (cursor === null || cursor === undefined || cursor === '') return { valid: true, value: null }
  if (typeof cursor !== 'string' || cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    return { valid: false }
  }
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!value || value.version !== 1
      || typeof value.acceptedAt !== 'string'
      || !Number.isFinite(Date.parse(value.acceptedAt))
      || new Date(value.acceptedAt).toISOString() !== value.acceptedAt
      || typeof value.id !== 'string'
      || !/^[0-9a-f-]{36}$/i.test(value.id)) {
      return { valid: false }
    }
    return { valid: true, value: { acceptedAt: value.acceptedAt, id: value.id } }
  } catch {
    return { valid: false }
  }
}

function commitmentHistoryRows(db, userId, limit, cursor) {
  const rows = cursor
    ? db.prepare(`
      select * from commitments
      where user_id=? and (accepted_at<? or (accepted_at=? and id<?))
      order by accepted_at desc, id desc limit ?
    `).all(userId, cursor.acceptedAt, cursor.acceptedAt, cursor.id, limit + 1)
    : db.prepare(`
      select * from commitments
      where user_id=?
      order by accepted_at desc, id desc limit ?
    `).all(userId, limit + 1)
  const hasMore = rows.length > limit
  const page = rows.slice(0, limit)
  return {
    history: page.map((row) => {
      const eventRows = db.prepare(`
        select event_type, recorded_at
        from commitment_events
        where commitment_id=? and user_id=?
        order by recorded_at desc, id desc
        limit ?
      `).all(row.id, userId, MAX_EVENT_SUMMARIES + 1)
      const eventsTruncated = eventRows.length > MAX_EVENT_SUMMARIES
      const events = eventRows.slice(0, MAX_EVENT_SUMMARIES).reverse().map((event) => ({
        eventType: event.event_type,
        recordedAt: event.recorded_at,
      }))
      return {
        commitment: rowToCommitment(row),
        events,
        eventsTruncated,
      }
    }),
    nextCursor: hasMore ? encodeHistoryCursor(page[page.length - 1]) : null,
  }
}

function writeMissed(db, row, userId, now, idempotencyKey) {
  const updated = db.prepare(`
    update commitments set status='MISSED', updated_at=?
    where id=? and user_id=? and status='ACTIVE' and deadline_at<?
  `).run(now, row.id, userId, now)
  if (updated.changes !== 1) return findOwnedCommitment(db, userId, row.id)
  insertEvent(db, {
    commitmentId: row.id,
    userId,
    eventType: 'MISSED',
    recordedAt: now,
    idempotencyKey,
  })
  return findOwnedCommitment(db, userId, row.id)
}

function reconcileCurrentCommitment(db, userId, clock) {
  const active = readActiveCommitment(db, userId)
  if (!active) return null
  const now = currentTime(clock).toISOString()
  if (Date.parse(now) <= Date.parse(active.deadline_at)) return active

  const idempotencyKey = `system:expiry:${active.id}`
  requestInTransaction(db, {
    userId,
    idempotencyKey,
    operation: 'reconcile-expiry',
    payload: { commitmentId: active.id },
    clock: () => new Date(now),
  }, (recordedAt) => {
    const current = findOwnedCommitment(db, userId, active.id)
    if (!current || current.status !== 'ACTIVE') return { ok: true, commitment: rowToCommitment(current) }
    const missed = writeMissed(db, current, userId, recordedAt, idempotencyKey)
    return { ok: true, commitment: rowToCommitment(missed) }
  })
  return findOwnedCommitment(db, userId, active.id)
}

function createCommitment(db, {
  userId,
  gateId,
  questId,
  durationHours,
  timeZone,
  recoveryForId = null,
}, now) {
  const active = readActiveCommitment(db, userId)
  if (active) return { ok: false, error: 'active-commitment-exists', commitment: rowToCommitment(active) }

  const eligible = eligibleStage(db, userId, gateId, questId)
  if (eligible.error) return { ok: false, error: eligible.error }
  if (!ACCEPTANCE_HOURS.has(durationHours)) return { ok: false, error: 'invalid-duration' }
  const zone = canonicalTimeZone(timeZone)
  if (!zone) return { ok: false, error: 'invalid-time-zone' }

  if (recoveryForId) {
    const original = findOwnedCommitment(db, userId, recoveryForId)
    if (!original || original.status !== 'MISSED') return { ok: false, error: 'recovery-source-not-missed' }
  }

  const acceptedAt = now
  const deadlineAt = new Date(Date.parse(acceptedAt) + durationHours * 60 * 60 * 1000).toISOString()
  const commitmentId = randomUUID()
  db.prepare(`
    insert into commitments(
      id,user_id,gate_id,quest_id,accepted_at,deadline_at,time_zone,status,completed_at,
      recovery_for_id,extension_used,created_at,updated_at
    ) values(?,?,?,?,?,?,?,'ACTIVE',null,?,0,?,?)
  `).run(commitmentId, userId, gateId, questId, acceptedAt, deadlineAt, zone, recoveryForId, acceptedAt, acceptedAt)

  const commitment = rowToCommitment(findOwnedCommitment(db, userId, commitmentId))
  return { ok: true, commitment }
}

function createRequestInput(userId, idempotencyKey, operation, payload, clock) {
  return { userId, idempotencyKey, operation, payload, clock }
}

function canonicalizeZoneForRequest(timeZone) {
  return canonicalTimeZone(timeZone) || timeZone
}

export function acceptCommitment(db, {
  userId,
  gateId,
  questId,
  durationHours,
  timeZone,
  idempotencyKey,
}, { clock = () => new Date() } = {}) {
  const input = createRequestInput(userId, idempotencyKey, 'accept', {
    gateId, questId, durationHours, timeZone: canonicalizeZoneForRequest(timeZone),
  }, clock)
  return runRequest(db, input, (now) => {
    const result = createCommitment(db, { userId, gateId, questId, durationHours, timeZone }, now)
    if (!result.ok) return result
    insertEvent(db, {
      commitmentId: result.commitment.id,
      userId,
      eventType: 'ACCEPTED',
      recordedAt: now,
      idempotencyKey,
      metadata: { durationHours },
    })
    return result
  })
}

export function getCurrentCommitment(db, { userId }, { clock = () => new Date() } = {}) {
  if (!validUserId(userId)) return { ok: false, error: 'invalid-user-id' }
  return transaction(db, () => rowToCommitment(reconcileCurrentCommitment(db, userId, clock)))
}

export function getCommitmentOverview(db, {
  userId,
  limit = MAX_HISTORY_PAGE_SIZE,
  cursor = null,
}, { clock = () => new Date() } = {}) {
  if (!validUserId(userId)) return { ok: false, error: 'invalid-user-id' }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_HISTORY_PAGE_SIZE) {
    return { ok: false, error: 'invalid-history-limit' }
  }
  const decodedCursor = decodeHistoryCursor(cursor)
  if (!decodedCursor.valid) return { ok: false, error: 'invalid-history-cursor' }

  return transaction(db, () => {
    const current = reconcileCurrentCommitment(db, userId, clock)
    const { history, nextCursor } = commitmentHistoryRows(db, userId, limit, decodedCursor.value)
    return {
      active: current?.status === 'ACTIVE' ? rowToCommitment(current) : null,
      history,
      nextCursor,
    }
  })
}

export function extendCommitment(db, {
  userId,
  commitmentId,
  extensionHours,
  idempotencyKey,
}, { clock = () => new Date() } = {}) {
  const input = createRequestInput(userId, idempotencyKey, 'extend', { commitmentId, extensionHours }, clock)
  return runRequest(db, input, (now) => {
    if (!Number.isInteger(extensionHours) || extensionHours < 1 || extensionHours > 24) {
      return { ok: false, error: 'invalid-extension' }
    }
    const row = findOwnedCommitment(db, userId, commitmentId)
    if (!row) return { ok: false, error: 'commitment-not-found' }
    if (row.status !== 'ACTIVE') return { ok: false, error: 'commitment-not-active', commitment: rowToCommitment(row) }
    if (Date.parse(now) >= Date.parse(row.deadline_at)) {
      if (Date.parse(now) === Date.parse(row.deadline_at)) {
        return { ok: false, error: 'extension-window-closed', commitment: rowToCommitment(row) }
      }
      const missed = writeMissed(db, row, userId, now, idempotencyKey)
      return { ok: false, error: 'deadline-passed', commitment: rowToCommitment(missed) }
    }
    if (row.extension_used) return { ok: false, error: 'extension-already-used', commitment: rowToCommitment(row) }

    const deadlineAt = new Date(Date.parse(row.deadline_at) + extensionHours * 60 * 60 * 1000).toISOString()
    db.prepare(`
      update commitments set deadline_at=?, extension_used=1, updated_at=?
      where id=? and user_id=? and status='ACTIVE' and extension_used=0
    `).run(deadlineAt, now, commitmentId, userId)
    const commitment = rowToCommitment(findOwnedCommitment(db, userId, commitmentId))
    insertEvent(db, {
      commitmentId,
      userId,
      eventType: 'EXTENDED',
      recordedAt: now,
      idempotencyKey,
      metadata: { extensionHours, previousDeadlineAt: row.deadline_at, deadlineAt },
    })
    return { ok: true, commitment }
  })
}

export function recordCompletion(db, {
  userId,
  commitmentId,
  idempotencyKey,
}, { clock = () => new Date() } = {}) {
  const input = createRequestInput(userId, idempotencyKey, 'complete', { commitmentId }, clock)
  return runRequest(db, input, (now) => {
    const row = findOwnedCommitment(db, userId, commitmentId)
    if (!row) return { ok: false, error: 'commitment-not-found' }
    if (row.status === 'MISSED') {
      insertEvent(db, {
        commitmentId,
        userId,
        eventType: 'LATE_REPORT_RECEIVED',
        recordedAt: now,
        idempotencyKey,
      })
      return { ok: true, commitment: rowToCommitment(row), lateReport: true }
    }
    if (row.status !== 'ACTIVE') return { ok: false, error: 'commitment-not-active', commitment: rowToCommitment(row) }

    const status = Date.parse(now) <= Date.parse(row.deadline_at) ? 'COMPLETED_ON_TIME' : 'COMPLETED_LATE'
    db.prepare(`
      update commitments set status=?, completed_at=?, updated_at=?
      where id=? and user_id=? and status='ACTIVE'
    `).run(status, now, now, commitmentId, userId)
    const commitment = rowToCommitment(findOwnedCommitment(db, userId, commitmentId))
    insertEvent(db, {
      commitmentId,
      userId,
      eventType: status,
      recordedAt: now,
      idempotencyKey,
    })
    return { ok: true, commitment }
  })
}

export function abandonCommitment(db, {
  userId,
  commitmentId,
  idempotencyKey,
}, { clock = () => new Date() } = {}) {
  const input = createRequestInput(userId, idempotencyKey, 'abandon', { commitmentId }, clock)
  return runRequest(db, input, (now) => {
    const row = findOwnedCommitment(db, userId, commitmentId)
    if (!row) return { ok: false, error: 'commitment-not-found' }
    if (row.status !== 'ACTIVE') return { ok: false, error: 'commitment-not-active', commitment: rowToCommitment(row) }
    if (Date.parse(now) > Date.parse(row.deadline_at)) {
      const missed = writeMissed(db, row, userId, now, idempotencyKey)
      return { ok: false, error: 'deadline-passed', commitment: rowToCommitment(missed) }
    }

    db.prepare(`
      update commitments set status='ABANDONED', updated_at=?
      where id=? and user_id=? and status='ACTIVE'
    `).run(now, commitmentId, userId)
    const commitment = rowToCommitment(findOwnedCommitment(db, userId, commitmentId))
    insertEvent(db, {
      commitmentId,
      userId,
      eventType: 'ABANDONED',
      recordedAt: now,
      idempotencyKey,
    })
    return { ok: true, commitment }
  })
}

export function createRecoveryCommitment(db, {
  userId,
  missedCommitmentId,
  gateId,
  questId,
  durationHours,
  timeZone,
  idempotencyKey,
}, { clock = () => new Date() } = {}) {
  const payload = {
    missedCommitmentId, gateId, questId, durationHours, timeZone: canonicalizeZoneForRequest(timeZone),
  }
  const input = createRequestInput(userId, idempotencyKey, 'recover', payload, clock)
  return runRequest(db, input, (now) => {
    const original = findOwnedCommitment(db, userId, missedCommitmentId)
    if (!original) return { ok: false, error: 'commitment-not-found' }
    if (original.status !== 'MISSED') return { ok: false, error: 'recovery-source-not-missed' }
    const result = createCommitment(db, {
      userId,
      gateId,
      questId,
      durationHours,
      timeZone,
      recoveryForId: missedCommitmentId,
    }, now)
    if (!result.ok) return result
    insertEvent(db, {
      commitmentId: result.commitment.id,
      userId,
      eventType: 'RECOVERY_ACCEPTED',
      recordedAt: now,
      idempotencyKey,
      metadata: { recoveryForId: missedCommitmentId },
    })
    return result
  })
}
