import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { registerUser } from './auth.js'
import { migrateDb, openDb } from './db.js'
import {
  abandonCommitment,
  acceptCommitment,
  createRecoveryCommitment,
  extendCommitment,
  getCurrentCommitment,
  recordCompletion,
} from './commitments.js'
import { getGateById } from '@/data/catalog'
import { createInitialState } from '@/services/progression/engine'

const GATE_ID = 'beast-01'
const FIRST_STAGE_ID = getGateById(GATE_ID).days[0].id
const SECOND_STAGE_ID = getGateById(GATE_ID).days[1].id
const BASE_TIME = '2026-11-18T10:00:00.000Z'
let nextUser = 1
let nextKey = 1

function fixedClock(value = BASE_TIME) {
  return () => new Date(value)
}

function addUser(db, name = `player-${nextUser++}`) {
  const user = registerUser(db, name, 'longenough', `${name}@example.com`)
  assert.ok(user.userId)
  const state = createInitialState({ name })
  db.prepare('insert into saves(user_id,state,updated_at,revision,device_id) values(?,?,?,?,?)')
    .run(user.userId, JSON.stringify(state), BASE_TIME, 1, 'test-device')
  return { userId: user.userId, state }
}

function fixture() {
  const db = openDb(':memory:')
  const user = addUser(db)
  return { db, ...user, close: () => db.close() }
}

function requestKey(prefix = 'request') {
  return `${prefix}-${nextKey++}`
}

function accept(f, options = {}) {
  return acceptCommitment(f.db, {
    userId: f.userId,
    gateId: options.gateId || GATE_ID,
    questId: options.questId || FIRST_STAGE_ID,
    durationHours: options.durationHours === undefined ? 24 : options.durationHours,
    timeZone: options.timeZone || 'UTC',
    idempotencyKey: options.idempotencyKey || requestKey('accept'),
  }, { clock: fixedClock(options.now || BASE_TIME) })
}

function events(db, commitmentId) {
  return db.prepare('select * from commitment_events where commitment_id=? order by rowid').all(commitmentId)
}

test('fresh migration creates commitment schema with foreign keys enabled', (t) => {
  const f = fixture()
  t.after(f.close)
  assert.equal(dbForeignKeys(f.db), 1)
  for (const table of ['commitments', 'commitment_events', 'commitment_requests']) {
    assert.ok(f.db.prepare("select name from sqlite_master where type='table' and name=?").get(table))
  }
  assert.equal(f.db.prepare('pragma foreign_key_check').all().length, 0)
})

test('migration adds commitment schema to an existing database without losing rows', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    create table users(id integer primary key, username text unique not null, salt text not null, hash text not null, created_at text not null);
    create table tokens(hash text primary key, user_id integer not null, created_at text not null);
    create table saves(user_id integer primary key, state text not null, updated_at text not null);
    insert into users(id,username,salt,hash,created_at) values(41,'legacy','salt','hash','2026-01-01T00:00:00.000Z');
    insert into tokens(hash,user_id,created_at) values('token-hash',41,'2026-01-01T00:00:00.000Z');
    insert into saves(user_id,state,updated_at) values(41,'{"preserve":true}','2026-01-01T00:00:00.000Z');
  `)
  try {
    migrateDb(db)
    assert.equal(db.prepare('select username from users where id=41').get().username, 'legacy')
    assert.ok(db.prepare('select expires_at from tokens where hash=?').get('token-hash').expires_at)
    assert.equal(db.prepare('select state from saves where user_id=41').get().state, '{"preserve":true}')
    assert.equal(dbForeignKeys(db), 1)
    assert.ok(db.prepare("select name from sqlite_master where type='table' and name='commitments'").get())
  } finally {
    db.close()
  }
})

test('commitment schema migration rolls back its DDL on failure', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('create table commitment_events(id text primary key)')
  try {
    assert.throws(() => migrateDb(db), /no such column: commitment_id/)
    assert.equal(db.prepare("select name from sqlite_master where type='table' and name='commitments'").get(), undefined)
    assert.equal(db.prepare("select name from sqlite_master where type='table' and name='commitment_requests'").get(), undefined)
    assert.ok(db.prepare("select name from sqlite_master where type='table' and name='commitment_events'").get())
  } finally {
    db.close()
  }
})

test('database enforces one active commitment per user', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  assert.equal(accepted.ok, true)
  assert.throws(() => f.db.prepare(`
    insert into commitments(
      id,user_id,gate_id,quest_id,accepted_at,deadline_at,time_zone,status,
      completed_at,recovery_for_id,extension_used,created_at,updated_at
    ) values(?,?,?,?,?,?,'UTC','ACTIVE',null,null,0,?,?)
  `).run('duplicate-active', f.userId, GATE_ID, FIRST_STAGE_ID, BASE_TIME,
    '2026-11-19T10:00:00.000Z', BASE_TIME, BASE_TIME), /UNIQUE constraint failed/)
})

test('acceptance validates durations, time zone, and canonical actionable stages', (t) => {
  const f = fixture()
  t.after(f.close)
  for (const durationHours of [1, 23, 25, 48.5, '24']) {
    assert.equal(accept(f, { durationHours }).error, 'invalid-duration')
  }
  assert.equal(accept(f, { timeZone: 'Not/A_Timezone' }).error, 'invalid-time-zone')
  assert.equal(accept(f, { gateId: 'unknown-gate', questId: 'unknown-stage' }).error, 'invalid-stage')
  const bossId = getGateById(GATE_ID).bossTrial.id
  assert.equal(accept(f, { questId: bossId }).error, 'invalid-stage')
  assert.equal(accept(f, { questId: SECOND_STAGE_ID }).error, 'stage-not-actionable')

  const locked = JSON.parse(f.db.prepare('select state from saves where user_id=?').get(f.userId).state)
  locked.progress.gates[GATE_ID].unlocked = false
  f.db.prepare('update saves set state=? where user_id=?').run(JSON.stringify(locked), f.userId)
  assert.equal(accept(f, { idempotencyKey: requestKey() }).error, 'locked-gate')

  locked.progress.gates[GATE_ID].unlocked = true
  locked.progress.gates[GATE_ID].days[1] = { completedAt: BASE_TIME, completedDate: '2026-11-18' }
  f.db.prepare('update saves set state=? where user_id=?').run(JSON.stringify(locked), f.userId)
  assert.equal(accept(f, { questId: FIRST_STAGE_ID, idempotencyKey: requestKey() }).error, 'stage-already-complete')
  assert.equal(accept(f, { questId: SECOND_STAGE_ID, idempotencyKey: requestKey() }).ok, true)
})

test('acceptance uses server time, captures a valid IANA zone, and stores the selected deadline', (t) => {
  const f = fixture()
  t.after(f.close)
  const result = accept(f, { durationHours: 72, timeZone: 'Asia/Kolkata' })
  assert.equal(result.ok, true)
  assert.equal(result.commitment.acceptedAt, BASE_TIME)
  assert.equal(result.commitment.deadlineAt, '2026-11-21T10:00:00.000Z')
  assert.equal(result.commitment.timeZone, new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata' }).resolvedOptions().timeZone)
  assert.equal(result.commitment.status, 'ACTIVE')
})

test('PROOF[P-API-03] idempotent retries replay results and reject changed operation or payload (idempotency-conflict)', (t) => {
  const f = fixture()
  t.after(f.close)
  const key = requestKey()
  const first = accept(f, { idempotencyKey: key })
  const retry = accept(f, { idempotencyKey: key })
  assert.deepEqual(retry, first)
  assert.equal(f.db.prepare('select count(*) as count from commitments').get().count, 1)
  assert.equal(f.db.prepare('select count(*) as count from commitment_events').get().count, 1)
  assert.equal(f.db.prepare('select count(*) as count from commitment_requests').get().count, 1)
  assert.equal(accept(f, { idempotencyKey: key, durationHours: 48 }).error, 'idempotency-conflict')
  assert.equal(extendCommitment(f.db, {
    userId: f.userId,
    commitmentId: first.commitment.id,
    extensionHours: 1,
    idempotencyKey: key,
  }).error, 'idempotency-conflict')
  assert.equal(f.db.prepare('select count(*) as count from commitment_events').get().count, 1)
})

test('rejected idempotent requests replay and distinct non-finite payloads conflict', (t) => {
  const f = fixture()
  t.after(f.close)
  const key = requestKey()
  const rejected = accept(f, { durationHours: Number.NaN, idempotencyKey: key })
  assert.equal(rejected.error, 'invalid-duration')
  assert.deepEqual(accept(f, { durationHours: Number.NaN, idempotencyKey: key }), rejected)
  assert.equal(accept(f, { durationHours: null, idempotencyKey: key }).error, 'idempotency-conflict')
  assert.equal(f.db.prepare('select count(*) as count from commitment_requests').get().count, 1)
  assert.equal(f.db.prepare('select count(*) as count from commitments').get().count, 0)
})

test('invalid user and reserved system idempotency keys are rejected', (t) => {
  const f = fixture()
  t.after(f.close)
  assert.equal(acceptCommitment(f.db, {
    userId: 0,
    gateId: GATE_ID,
    questId: FIRST_STAGE_ID,
    durationHours: 24,
    timeZone: 'UTC',
    idempotencyKey: requestKey(),
  }).error, 'invalid-user-id')
  assert.equal(accept(f, { idempotencyKey: 'system:expiry:test' }).error, 'invalid-idempotency-key')
})

test('completion at deadline is on time and completion after deadline can be late', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  const deadline = accepted.commitment.deadlineAt
  const onTime = recordCompletion(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    idempotencyKey: requestKey('complete'),
  }, { clock: fixedClock(deadline) })
  assert.equal(onTime.commitment.status, 'COMPLETED_ON_TIME')
  assert.equal(onTime.commitment.completedAt, deadline)

  const other = fixture()
  t.after(other.close)
  const lateAccepted = accept(other)
  const late = recordCompletion(other.db, {
    userId: other.userId,
    commitmentId: lateAccepted.commitment.id,
    idempotencyKey: requestKey('complete'),
  }, { clock: fixedClock('2026-11-19T10:00:00.001Z') })
  assert.equal(late.commitment.status, 'COMPLETED_LATE')
})

test('database rejects completion timestamps inconsistent with terminal status', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  assert.throws(() => f.db.prepare(`
    update commitments set status='COMPLETED_ON_TIME', completed_at=?
    where id=? and user_id=?
  `).run('2026-11-19T10:00:00.001Z', accepted.commitment.id, f.userId), /completion time does not match/)
  assert.throws(() => f.db.prepare(`
    update commitments set status='COMPLETED_LATE', completed_at=?
    where id=? and user_id=?
  `).run(accepted.commitment.deadlineAt, accepted.commitment.id, f.userId), /completion time does not match/)
  assert.equal(f.db.prepare('select status from commitments where id=?').get(accepted.commitment.id).status, 'ACTIVE')
})

test('expiry is strict-after-deadline and MISSED remains permanent after a late report', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  const deadline = accepted.commitment.deadlineAt
  assert.equal(getCurrentCommitment(f.db, { userId: f.userId }, { clock: fixedClock(deadline) }).status, 'ACTIVE')
  const missed = getCurrentCommitment(f.db, { userId: f.userId }, {
    clock: fixedClock('2026-11-19T10:00:00.001Z'),
  })
  assert.equal(missed.status, 'MISSED')
  const report = recordCompletion(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    idempotencyKey: requestKey('late-report'),
  }, { clock: fixedClock('2026-11-19T10:01:00.000Z') })
  assert.equal(report.commitment.status, 'MISSED')
  assert.equal(report.lateReport, true)
  assert.deepEqual(events(f.db, accepted.commitment.id).map((event) => event.event_type), ['ACCEPTED', 'MISSED', 'LATE_REPORT_RECEIVED'])
  assert.equal(f.db.prepare('select completed_at from commitments where id=?').get(accepted.commitment.id).completed_at, null)
})

test('extension succeeds once before deadline and is rejected at the exact boundary', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  const first = extendCommitment(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    extensionHours: 24,
    idempotencyKey: requestKey('extend'),
  }, { clock: fixedClock('2026-11-18T11:00:00.000Z') })
  assert.equal(first.ok, true)
  assert.equal(first.commitment.deadlineAt, '2026-11-20T10:00:00.000Z')
  const second = extendCommitment(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    extensionHours: 1,
    idempotencyKey: requestKey('extend'),
  }, { clock: fixedClock('2026-11-18T12:00:00.000Z') })
  assert.equal(second.error, 'extension-already-used')
  const boundary = extendCommitment(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    extensionHours: 1,
    idempotencyKey: requestKey('extend'),
  }, { clock: fixedClock(first.commitment.deadlineAt) })
  assert.equal(boundary.error, 'extension-window-closed')
  assert.equal(boundary.commitment.status, 'ACTIVE')
})

test('extension after deadline reconciles to MISSED; abandonment records its own terminal state', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  const afterDeadline = extendCommitment(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    extensionHours: 2,
    idempotencyKey: requestKey('extend'),
  }, { clock: fixedClock('2026-11-19T10:00:00.001Z') })
  assert.equal(afterDeadline.error, 'deadline-passed')
  assert.equal(afterDeadline.commitment.status, 'MISSED')

  const other = fixture()
  t.after(other.close)
  const active = accept(other)
  const abandoned = abandonCommitment(other.db, {
    userId: other.userId,
    commitmentId: active.commitment.id,
    idempotencyKey: requestKey('abandon'),
  }, { clock: fixedClock('2026-11-18T12:00:00.000Z') })
  assert.equal(abandoned.commitment.status, 'ABANDONED')
})

test('abandonment after expiry records MISSED instead of overwriting the deadline outcome', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  const result = abandonCommitment(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    idempotencyKey: requestKey('abandon'),
  }, { clock: fixedClock('2026-11-19T10:00:00.001Z') })
  assert.equal(result.error, 'deadline-passed')
  assert.equal(result.commitment.status, 'MISSED')
})

test('recovery links a new commitment and never mutates the original MISSED commitment', (t) => {
  const f = fixture()
  t.after(f.close)
  const missed = accept(f)
  getCurrentCommitment(f.db, { userId: f.userId }, { clock: fixedClock('2026-11-19T10:00:00.001Z') })
  const originalBefore = f.db.prepare('select * from commitments where id=?').get(missed.commitment.id)
  const recovered = createRecoveryCommitment(f.db, {
    userId: f.userId,
    missedCommitmentId: missed.commitment.id,
    gateId: GATE_ID,
    questId: FIRST_STAGE_ID,
    durationHours: 48,
    timeZone: 'UTC',
    idempotencyKey: requestKey('recover'),
  }, { clock: fixedClock('2026-11-19T11:00:00.000Z') })
  assert.equal(recovered.ok, true)
  assert.equal(recovered.commitment.recoveryForId, missed.commitment.id)
  assert.equal(f.db.prepare('select status from commitments where id=?').get(missed.commitment.id).status, 'MISSED')
  assert.equal(f.db.prepare('select count(*) as count from commitment_events where commitment_id=?').get(missed.commitment.id).count, 2)

  abandonCommitment(f.db, {
    userId: f.userId,
    commitmentId: recovered.commitment.id,
    idempotencyKey: requestKey('abandon'),
  }, { clock: fixedClock('2026-11-19T12:00:00.000Z') })
  const state = JSON.parse(f.db.prepare('select state from saves where user_id=?').get(f.userId).state)
  state.progress.gates[GATE_ID].days[1] = { completedAt: BASE_TIME, completedDate: '2026-11-18' }
  f.db.prepare('update saves set state=? where user_id=?').run(JSON.stringify(state), f.userId)
  const duplicateStage = createRecoveryCommitment(f.db, {
    userId: f.userId,
    missedCommitmentId: missed.commitment.id,
    gateId: GATE_ID,
    questId: FIRST_STAGE_ID,
    durationHours: 24,
    timeZone: 'UTC',
    idempotencyKey: requestKey('recover'),
  })
  assert.equal(duplicateStage.error, 'stage-already-complete')
  assert.deepEqual(f.db.prepare('select * from commitments where id=?').get(missed.commitment.id), originalBefore)
})

test('service operations are scoped to the supplied user', (t) => {
  const f = fixture()
  t.after(f.close)
  const second = addUser(f.db)
  const accepted = accept(f)
  assert.equal(getCurrentCommitment(f.db, { userId: second.userId }), null)
  assert.equal(extendCommitment(f.db, {
    userId: second.userId,
    commitmentId: accepted.commitment.id,
    extensionHours: 1,
    idempotencyKey: requestKey('extend'),
  }).error, 'commitment-not-found')
  assert.equal(recordCompletion(f.db, {
    userId: second.userId,
    commitmentId: accepted.commitment.id,
    idempotencyKey: requestKey('complete'),
  }).error, 'commitment-not-found')
})

test('event history rejects updates and deletes at the database level', (t) => {
  const f = fixture()
  t.after(f.close)
  const second = addUser(f.db)
  const accepted = accept(f)
  const event = events(f.db, accepted.commitment.id)[0]
  assert.throws(() => f.db.prepare(`
    insert into commitment_events(id,commitment_id,user_id,event_type,recorded_at,idempotency_key,metadata_json)
    values(?,?,?,'MISSED',?,null,'{}')
  `).run('wrong-owner-event', accepted.commitment.id, second.userId, BASE_TIME), /FOREIGN KEY constraint failed/)
  assert.throws(() => f.db.prepare('update commitment_events set event_type=? where id=?').run('MISSED', event.id), /append-only/)
  assert.throws(() => f.db.prepare('delete from commitment_events where id=?').run(event.id), /append-only/)
})

test('event insertion failure rolls back commitment, event, and idempotency writes', (t) => {
  const f = fixture()
  t.after(f.close)
  f.db.exec(`
    create trigger fail_commitment_event
    before insert on commitment_events
    when new.event_type='ACCEPTED'
    begin select raise(abort, 'injected event failure'); end;
  `)
  const key = requestKey()
  assert.throws(() => accept(f, { idempotencyKey: key }), /injected event failure/)
  assert.equal(f.db.prepare('select count(*) as count from commitments').get().count, 0)
  assert.equal(f.db.prepare('select count(*) as count from commitment_events').get().count, 0)
  assert.equal(f.db.prepare('select count(*) as count from commitment_requests').get().count, 0)
})

test('failed event insertion rolls back an extension transition and its idempotency record', (t) => {
  const f = fixture()
  t.after(f.close)
  const accepted = accept(f)
  f.db.exec(`
    create trigger fail_extension_event
    before insert on commitment_events
    when new.event_type='EXTENDED'
    begin select raise(abort, 'injected extension event failure'); end;
  `)
  assert.throws(() => extendCommitment(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    extensionHours: 2,
    idempotencyKey: requestKey('extend'),
  }, { clock: fixedClock('2026-11-18T11:00:00.000Z') }), /injected extension event failure/)
  const unchanged = f.db.prepare('select status,deadline_at,extension_used from commitments where id=?').get(accepted.commitment.id)
  assert.equal(unchanged.status, 'ACTIVE')
  assert.equal(unchanged.deadline_at, accepted.commitment.deadlineAt)
  assert.equal(unchanged.extension_used, 0)
  assert.equal(f.db.prepare('select count(*) as count from commitment_requests').get().count, 1)
  assert.equal(events(f.db, accepted.commitment.id).length, 1)
})

test('commitment operations never write player save data', (t) => {
  const f = fixture()
  t.after(f.close)
  const before = f.db.prepare('select state from saves where user_id=?').get(f.userId).state
  const accepted = accept(f)
  extendCommitment(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    extensionHours: 1,
    idempotencyKey: requestKey('extend'),
  }, { clock: fixedClock('2026-11-18T11:00:00.000Z') })
  recordCompletion(f.db, {
    userId: f.userId,
    commitmentId: accepted.commitment.id,
    idempotencyKey: requestKey('complete'),
  }, { clock: fixedClock('2026-11-18T12:00:00.000Z') })
  const after = f.db.prepare('select state from saves where user_id=?').get(f.userId).state
  assert.equal(after, before)
})

test('concurrent requests serialize across independent SQLite connections', { timeout: 30000 }, async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mythic-commitment-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const dbPath = path.join(directory, 'shared.sqlite')
  const setup = openDb(dbPath)
  const user = addUser(setup, `concurrent-${nextUser++}`)
  setup.close()

  const identical = await runConcurrent(dbPath, [
    { action: 'accept', userId: user.userId, key: 'same-request', now: BASE_TIME },
    { action: 'accept', userId: user.userId, key: 'same-request', now: BASE_TIME },
  ])
  assert.equal(identical[0].commitment.id, identical[1].commitment.id)
  assert.equal(identical.filter((result) => result.ok).length, 2)

  const db = openDb(dbPath)
  abandonCommitment(db, {
    userId: user.userId,
    commitmentId: identical[0].commitment.id,
    idempotencyKey: 'release-identical',
  }, { clock: fixedClock(BASE_TIME) })
  db.close()

  const competing = await runConcurrent(dbPath, [
    { action: 'accept', userId: user.userId, key: 'racing-a', now: BASE_TIME },
    { action: 'accept', userId: user.userId, key: 'racing-b', now: BASE_TIME },
  ])
  assert.equal(competing.filter((result) => result.ok).length, 1)
  assert.equal(competing.filter((result) => result.error === 'active-commitment-exists').length, 1)

  const accepted = competing.find((result) => result.ok).commitment
  const terminalRace = await runConcurrent(dbPath, [
    { action: 'complete', userId: user.userId, commitmentId: accepted.id, key: 'racing-completion', now: '2026-11-19T10:00:00.001Z' },
    { action: 'reconcile', userId: user.userId, now: '2026-11-19T10:00:00.001Z' },
  ])
  assert.equal(terminalRace.length, 2)

  const finalDb = openDb(dbPath)
  try {
    const final = finalDb.prepare('select status from commitments where id=?').get(accepted.id).status
    assert.ok(['MISSED', 'COMPLETED_LATE'].includes(final))
    const terminalEvents = events(finalDb, accepted.id).filter((event) => ['MISSED', 'COMPLETED_LATE'].includes(event.event_type))
    assert.equal(terminalEvents.length, 1)
    assert.equal(finalDb.prepare("select count(*) as count from commitments where user_id=? and status='ACTIVE'").get(user.userId).count, 0)
  } finally {
    finalDb.close()
  }
})

function dbForeignKeys(db) {
  return db.prepare('pragma foreign_keys').get().foreign_keys
}

async function runConcurrent(dbPath, commands) {
  const serviceUrl = new URL('./commitments.js', import.meta.url).href
  const loaderUrl = new URL('./register.mjs', import.meta.url).href
  const source = `
    import { parentPort, workerData } from 'node:worker_threads'
    import { DatabaseSync } from 'node:sqlite'
    const db = new DatabaseSync(workerData.dbPath)
    db.exec('pragma foreign_keys=on; pragma busy_timeout=10000')
    const service = await import(workerData.serviceUrl)
    parentPort.postMessage({ ready: true })
    parentPort.once('message', ({ command }) => {
      try {
        const clock = () => new Date(command.now)
        let result
        if (command.action === 'accept') {
          result = service.acceptCommitment(db, {
            userId: command.userId,
            gateId: workerData.gateId,
            questId: workerData.stageId,
            durationHours: 24,
            timeZone: 'UTC',
            idempotencyKey: command.key,
          }, { clock })
        } else if (command.action === 'complete') {
          result = service.recordCompletion(db, {
            userId: command.userId,
            commitmentId: command.commitmentId,
            idempotencyKey: command.key,
          }, { clock })
        } else {
          result = service.getCurrentCommitment(db, { userId: command.userId }, { clock })
        }
        parentPort.postMessage({ result })
      } catch (error) {
        parentPort.postMessage({ error: error.message })
      } finally {
        db.close()
        parentPort.close()
      }
    })
  `

  const workers = commands.map((command) => {
    let resolveReady
    let resolveResult
    let rejectReady
    let rejectResult
    let resultReceived = false
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
    const result = new Promise((resolve, reject) => {
      resolveResult = resolve
      rejectResult = reject
    })
    const fail = (error) => {
      rejectReady(error)
      rejectResult(error)
    }
    const worker = new Worker(source, {
      eval: true,
      workerData: { dbPath, serviceUrl, gateId: GATE_ID, stageId: FIRST_STAGE_ID, command },
      execArgv: ['--import', loaderUrl],
    })
    worker.on('message', (message) => {
      if (message.ready) resolveReady()
      else if (message.error) fail(new Error(message.error))
      else {
        resultReceived = true
        resolveResult(message.result)
      }
    })
    worker.on('error', fail)
    worker.on('exit', (code) => {
      if (code !== 0 || !resultReceived) fail(new Error(`commitment worker exited before returning a result (code ${code})`))
    })
    return { worker, ready, result }
  })
  await Promise.all(workers.map(({ ready }) => ready))
  for (let index = 0; index < workers.length; index += 1) {
    workers[index].worker.postMessage({ command: commands[index] })
  }
  return Promise.all(workers.map(({ result }) => result))
}
