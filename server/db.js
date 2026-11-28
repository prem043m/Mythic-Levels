import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { resolveSessionTtlSeconds } from './securityConfig.js'
import { asClock, systemClock } from './platform/clock.js'
import { runMigrations } from './platform/migrations.js'

export function migrateDb(db, sessionTtlSeconds = resolveSessionTtlSeconds(), clock = systemClock) {
  const ttlSeconds = resolveSessionTtlSeconds(sessionTtlSeconds, clock)
  runMigrations(db, { clock, sessionTtlSeconds: ttlSeconds })
  return db
}

export function openDb(file = process.env.MYTHIC_DB || process.env.DB_PATH || 'server/data/mythic.db', sessionTtlSeconds = resolveSessionTtlSeconds(), clock = systemClock) {
  const ttlSeconds = resolveSessionTtlSeconds(sessionTtlSeconds, clock)
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true })
  return migrateDb(new DatabaseSync(file), ttlSeconds, clock)
}
