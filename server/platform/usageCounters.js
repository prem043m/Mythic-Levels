import { asClock } from './clock.js'

export function getUsageCount(db, userId, action, period) {
  const row = db.prepare('select count from usage_counters where user_id=? and action=? and period=?').get(userId, action, period)
  return row ? row.count : 0
}

export function incrementUsageCount(db, userId, action, period, clock = () => new Date()) {
  const clk = asClock(clock)
  const nowIso = clk.iso()
  db.prepare(`
    insert into usage_counters(user_id, action, period, count, updated_at)
    values(?, ?, ?, 1, ?)
    on conflict(user_id, action, period)
    do update set count = count + 1, updated_at = excluded.updated_at
  `).run(userId, action, period, nowIso)
  return getUsageCount(db, userId, action, period)
}
