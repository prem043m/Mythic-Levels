/**
 * Pure Server-Side Coach Context Builder (WP-B5)
 * Builds assistant context strictly from server state.
 *
 * Strict Privacy Invariant:
 * - NO reflection text
 * - NO email address
 * - NO username
 * - NO passwords, salts or session tokens
 */
import { getGateById } from '@/data/catalog'

export function buildCoachContext(db, { userId, gateId = null, stageId = null } = {}) {
  let level = 1
  let streak = 0
  let gateTitle = 'General Path Guidance'
  let stagePrompt = 'Hold steady attention and observe daily practices.'
  let recentReasonCodes = []

  // 1. Resolve progression stats from saves table
  if (db && userId) {
    try {
      const saveRow = db.prepare('select state from saves where user_id=?').get(userId)
      if (saveRow?.state) {
        const state = JSON.parse(saveRow.state)
        level = state?.stats?.level || state?.progression?.level || 1
        streak = state?.stats?.streak || state?.progression?.streak || 0
      }
    } catch {
      // Keep defaults
    }

    // 2. Resolve recent accepted reason codes from commitment_events (no reflection text)
    try {
      const eventRows = db.prepare(`
        select metadata_json from commitment_events
        where user_id=? and event_type in ('ACCEPTED', 'COMPLETED_ON_TIME', 'RECOVERY_ACCEPTED')
        order by recorded_at desc limit 5
      `).all(userId)

      for (const row of eventRows) {
        try {
          if (row.metadata_json) {
            const meta = JSON.parse(row.metadata_json)
            if (Array.isArray(meta.reasonCodes)) {
              recentReasonCodes.push(...meta.reasonCodes)
            } else if (meta.eventType) {
              recentReasonCodes.push(meta.eventType)
            }
          }
        } catch {}
      }
      recentReasonCodes = [...new Set(recentReasonCodes)].slice(0, 5)
    } catch {
      // Keep empty
    }
  }

  // 3. Resolve Gate and Stage catalog metadata
  if (gateId) {
    const gate = getGateById(gateId)
    if (gate) {
      gateTitle = gate.name || gate.characteristic || gateId
      if (stageId && Array.isArray(gate.days)) {
        const stage = gate.days.find((d) => d.id === stageId)
        if (stage?.task) stagePrompt = stage.task
      }
    }
  }

  const context = {
    gateTitle,
    stagePrompt,
    level: Math.max(1, Number(level) || 1),
    streak: Math.max(0, Number(streak) || 0),
    recentReasonCodes: recentReasonCodes.length > 0 ? recentReasonCodes : ['ON_TOPIC'],
  }

  return Object.freeze(context)
}
