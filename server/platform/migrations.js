import { asClock } from './clock.js'

export function runMigrations(db, { clock = () => new Date(), sessionTtlSeconds } = {}) {
  const clk = asClock(clock)
  db.exec('pragma foreign_keys = on')
  db.exec(`
    create table if not exists schema_migrations(
      version integer primary key,
      name text not null,
      applied_at text not null
    );
  `)

  const migrations = [
    { version: 1, name: '001_baseline', run: migrate001Baseline },
    { version: 2, name: '002_usage_counters', run: migrate002UsageCounters },
    { version: 3, name: '003_settings', run: migrate003Settings },
    { version: 4, name: '004_progression', run: migrate004Progression },
    { version: 5, name: '005_daily_quests', run: migrate005DailyQuests },
    { version: 6, name: '006_admin_notify', run: migrate006AdminNotify },
    { version: 7, name: '007_user_timezone', run: migrate007UserTimeZone },
  ]

  const appliedRows = db.prepare('select version from schema_migrations').all()
  const appliedSet = new Set(appliedRows.map((r) => r.version))
  const pending = migrations.filter((m) => !appliedSet.has(m.version))
  if (pending.length === 0) return

  for (const m of pending) {
    db.exec('begin immediate')
    try {
      m.run(db, { clock: clk, sessionTtlSeconds })
      db.prepare('insert into schema_migrations(version, name, applied_at) values(?, ?, ?)').run(
        m.version,
        m.name,
        clk.iso(),
      )
      db.exec('commit')
    } catch (err) {
      db.exec('rollback')
      throw err
    }
  }
}

function migrate001Baseline(db, { clock, sessionTtlSeconds = 86400 } = {}) {
  const clk = asClock(clock)
  db.exec(`
    create table if not exists users(id integer primary key, username text unique not null, salt text not null, hash text not null, created_at text not null, email text, email_verified_at text);
    create table if not exists tokens(hash text primary key, user_id integer not null, created_at text not null, expires_at text not null);
    create table if not exists saves(user_id integer primary key, state text not null, updated_at text not null, revision integer not null default 1, device_id text);
    create table if not exists email_tokens(hash text primary key, user_id integer not null, purpose text not null, expires_at text not null);
    create table if not exists verification_codes(user_id integer primary key, hash text not null, expires_at text not null, attempts integer not null default 0, sent_at text not null, verifier_version integer not null default 1);
  `)

  // Additive migrations for existing accounts, sessions, saves, and OTP challenges
  const cols = db.prepare('pragma table_info(users)').all().map((c) => c.name)
  if (!cols.includes('email')) db.exec('alter table users add column email text')
  if (!cols.includes('email_verified_at')) db.exec('alter table users add column email_verified_at text')
  const tokenCols = db.prepare('pragma table_info(tokens)').all().map((c) => c.name)
  if (!tokenCols.includes('expires_at')) db.exec('alter table tokens add column expires_at text')

  const ttlMs = sessionTtlSeconds * 1000
  const migrationNow = clk.nowMs()
  const tokenRows = db.prepare('select hash, created_at from tokens where expires_at is null').all()
  const updateTokenExpiry = db.prepare('update tokens set expires_at=? where hash=?')
  const deleteToken = db.prepare('delete from tokens where hash=?')
  for (const row of tokenRows) {
    const createdAt = Date.parse(row.created_at)
    if (!Number.isFinite(createdAt)) {
      deleteToken.run(row.hash)
      continue
    }
    const expiresAt = Math.min(createdAt + ttlMs, migrationNow + ttlMs)
    if (!Number.isFinite(expiresAt) || expiresAt > 8.64e15 || expiresAt < -8.64e15) {
      deleteToken.run(row.hash)
      continue
    }
    updateTokenExpiry.run(new Date(expiresAt).toISOString(), row.hash)
  }

  const verificationCols = db.prepare('pragma table_info(verification_codes)').all().map((c) => c.name)
  if (!verificationCols.includes('verifier_version')) db.exec('alter table verification_codes add column verifier_version integer')
  db.prepare('delete from verification_codes where verifier_version is null').run()

  const saveCols = db.prepare('pragma table_info(saves)').all().map((c) => c.name)
  if (!saveCols.includes('revision')) db.exec('alter table saves add column revision integer not null default 1')
  if (!saveCols.includes('device_id')) db.exec('alter table saves add column device_id text')
  db.exec('create unique index if not exists users_email on users(email)')

  // Commitment schema
  db.exec(`
    create table if not exists commitments(
      id text primary key,
      user_id integer not null references users(id),
      gate_id text not null,
      quest_id text not null,
      accepted_at text not null,
      deadline_at text not null,
      time_zone text not null,
      status text not null check(status in ('ACTIVE','COMPLETED_ON_TIME','COMPLETED_LATE','MISSED','ABANDONED','EXCUSED')),
      completed_at text,
      recovery_for_id text,
      extension_used integer not null default 0 check(extension_used in (0,1)),
      created_at text not null,
      updated_at text not null,
      check(deadline_at > accepted_at),
      check(
        (status in ('COMPLETED_ON_TIME','COMPLETED_LATE') and completed_at is not null)
        or (status not in ('COMPLETED_ON_TIME','COMPLETED_LATE') and completed_at is null)
      ),
      unique(id, user_id),
      foreign key(recovery_for_id, user_id) references commitments(id, user_id)
    );
    create unique index if not exists commitments_one_active_per_user
      on commitments(user_id) where status='ACTIVE';
    create index if not exists commitments_user_history
      on commitments(user_id, accepted_at desc);
    create trigger if not exists commitments_completion_time_insert
      before insert on commitments
      when
        (new.status='COMPLETED_ON_TIME' and (
          julianday(new.completed_at) is null
          or julianday(new.deadline_at) is null
          or julianday(new.completed_at)>julianday(new.deadline_at)
        ))
        or
        (new.status='COMPLETED_LATE' and (
          julianday(new.completed_at) is null
          or julianday(new.deadline_at) is null
          or julianday(new.completed_at)<=julianday(new.deadline_at)
        ))
      begin select raise(abort, 'completion time does not match commitment status'); end;
    create trigger if not exists commitments_completion_time_update
      before update on commitments
      when
        (new.status='COMPLETED_ON_TIME' and (
          julianday(new.completed_at) is null
          or julianday(new.deadline_at) is null
          or julianday(new.completed_at)>julianday(new.deadline_at)
        ))
        or
        (new.status='COMPLETED_LATE' and (
          julianday(new.completed_at) is null
          or julianday(new.deadline_at) is null
          or julianday(new.completed_at)<=julianday(new.deadline_at)
        ))
      begin select raise(abort, 'completion time does not match commitment status'); end;

    create table if not exists commitment_requests(
      user_id integer not null references users(id),
      idempotency_key text not null check(length(idempotency_key) between 1 and 128),
      operation text not null,
      request_hash text not null check(length(request_hash)=64),
      response_json text not null check(length(response_json)<=4096),
      commitment_id text,
      created_at text not null,
      primary key(user_id, idempotency_key),
      foreign key(commitment_id, user_id) references commitments(id, user_id)
    );

    create table if not exists commitment_events(
      id text primary key,
      commitment_id text not null,
      user_id integer not null references users(id),
      event_type text not null check(event_type in (
        'ACCEPTED','EXTENDED','COMPLETED_ON_TIME','COMPLETED_LATE',
        'MISSED','LATE_REPORT_RECEIVED','ABANDONED','RECOVERY_ACCEPTED'
      )),
      recorded_at text not null,
      idempotency_key text,
      metadata_json text not null check(length(metadata_json)<=2048),
      unique(user_id, idempotency_key),
      foreign key(commitment_id, user_id) references commitments(id, user_id)
    );
    create index if not exists commitment_events_history
      on commitment_events(commitment_id, recorded_at);
    create trigger if not exists commitment_events_no_update
      before update on commitment_events
      begin select raise(abort, 'commitment events are append-only'); end;
    create trigger if not exists commitment_events_no_delete
      before delete on commitment_events
      begin select raise(abort, 'commitment events are append-only'); end;
  `)
}

function migrate002UsageCounters(db) {
  db.exec(`
    create table if not exists usage_counters(
      user_id integer not null references users(id),
      action text not null,
      period text not null,
      count integer not null default 0,
      updated_at text not null,
      primary key(user_id, action, period)
    );
    create index if not exists usage_counters_lookup
      on usage_counters(user_id, action, period);
  `)
}

function migrate003Settings(db) {
  db.exec(`
    create table if not exists user_settings(
      user_id integer primary key references users(id),
      coach_ai_consent integer not null default 0 check(coach_ai_consent in (0, 1)),
      semantic_consent integer not null default 0 check(semantic_consent in (0, 1)),
      updated_at text not null
    );
  `)
}

function migrate004Progression(db) {
  db.exec(`
    create table if not exists progression_state(
      user_id integer primary key references users(id),
      state_json text not null,
      revision integer not null default 1,
      legacy_imported_at text,
      updated_at text not null
    );

    create table if not exists reward_ledger(
      id text primary key,
      user_id integer not null references users(id),
      submission_id text,
      entry_type text not null check(entry_type in ('LEGACY_IMPORT','STAGE_REWARD')),
      gate_id text,
      quest_id text,
      xp integer not null default 0,
      cp integer not null default 0,
      ap integer not null default 0,
      mp integer not null default 0,
      sp integer not null default 0,
      dp integer not null default 0,
      kp integer not null default 0,
      metadata_json text not null default '{}',
      created_at text not null
    );
    create index if not exists reward_ledger_user_idx
      on reward_ledger(user_id, created_at desc);
    create trigger if not exists reward_ledger_no_update
      before update on reward_ledger
      begin select raise(abort, 'reward ledger is append-only'); end;
    create trigger if not exists reward_ledger_no_delete
      before delete on reward_ledger
      begin select raise(abort, 'reward ledger is append-only'); end;

    create table if not exists stage_evaluations(
      id text primary key,
      user_id integer not null references users(id),
      gate_id text not null,
      quest_id text not null,
      attempt_state text not null,
      decision text not null,
      alg01_score real,
      alg01_confidence real,
      alg13_category text,
      alg13_quality_mul real,
      semantic_status text,
      reason_codes_json text not null default '[]',
      created_at text not null
    );
    create index if not exists stage_evaluations_user_idx
      on stage_evaluations(user_id, created_at desc);

    create table if not exists progression_idempotency(
      user_id integer not null references users(id),
      idempotency_key text not null check(length(idempotency_key) between 1 and 128),
      operation text not null,
      request_hash text not null check(length(request_hash)=64),
      response_status integer not null,
      response_json text not null,
      created_at text not null,
      primary key(user_id, idempotency_key)
    );
  `)
}

function migrate005DailyQuests(db) {
  db.exec(`
    drop trigger if exists reward_ledger_no_update;
    drop trigger if exists reward_ledger_no_delete;
    drop index if exists reward_ledger_user_idx;

    create table reward_ledger_v2(
      id text primary key,
      user_id integer not null references users(id),
      submission_id text,
      entry_type text not null check(entry_type in (
        'LEGACY_IMPORT',
        'STAGE_REWARD',
        'QUEST_ACCEPTED',
        'QUEST_LAPSED',
        'QUEST_RESTARTED',
        'QUEST_COMPLETED',
        'QUEST_REWARD'
      )),
      gate_id text,
      quest_id text,
      xp integer not null default 0,
      cp integer not null default 0,
      ap integer not null default 0,
      mp integer not null default 0,
      sp integer not null default 0,
      dp integer not null default 0,
      kp integer not null default 0,
      metadata_json text not null default '{}',
      created_at text not null
    );

    insert into reward_ledger_v2(
      id, user_id, submission_id, entry_type, gate_id, quest_id,
      xp, cp, ap, mp, sp, dp, kp, metadata_json, created_at
    )
    select
      id, user_id, submission_id, entry_type, gate_id, quest_id,
      xp, cp, ap, mp, sp, dp, kp, metadata_json, created_at
    from reward_ledger;

    drop table reward_ledger;
    alter table reward_ledger_v2 rename to reward_ledger;

    create index if not exists reward_ledger_user_idx
      on reward_ledger(user_id, created_at desc);
    create trigger if not exists reward_ledger_no_update
      before update on reward_ledger
      begin select raise(abort, 'reward ledger is append-only'); end;
    create trigger if not exists reward_ledger_no_delete
      before delete on reward_ledger
      begin select raise(abort, 'reward ledger is append-only'); end;
  `)
}

function migrate006AdminNotify(db) {
  db.exec(`
    create table if not exists admin_notify_outbox(
      id text primary key,
      event_id text unique not null,
      kind text not null check(kind in (
        'account.registered',
        'account.verified',
        'progression.first-stage-accepted',
        'admin.test'
      )),
      payload_json text not null,
      status text not null default 'pending' check(status in ('pending','sent','failed','digested')),
      attempts integer not null default 0,
      next_attempt_at text,
      last_error_code text,
      created_at text not null,
      sent_at text
    );
    create index if not exists admin_notify_outbox_status_idx
      on admin_notify_outbox(status, next_attempt_at, created_at);
  `)
}

function migrate007UserTimeZone(db) {
  const cols = db.prepare('pragma table_info(user_settings)').all().map((c) => c.name)
  if (!cols.includes('time_zone')) {
    db.exec("alter table user_settings add column time_zone text not null default 'Asia/Kolkata'")
  }
}
