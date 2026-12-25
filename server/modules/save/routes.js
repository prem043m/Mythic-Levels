import { createInitialState, validateLoadedState } from '@/services/progression/engine'
import { asClock } from '../../platform/clock.js'
import { isServerProgressionEnabled, SERVER_OWNED_PLAYER_FIELDS } from '../progression/service.js'

export async function handleSaveRoute({
  req,
  res,
  route,
  user,
  db,
  clock,
  env = process.env,
  readJson,
  send,
}) {
  if (route === 'GET /api/save') {
    const row = db.prepare('select state, updated_at, revision, device_id from saves where user_id=?').get(user.userId)
    return send(
      res,
      200,
      row
        ? { state: JSON.parse(row.state), updatedAt: row.updated_at, revision: row.revision, deviceId: row.device_id }
        : { state: null, revision: 0 },
    )
  }

  if (route === 'PUT /api/save') {
    const { state, baseRevision, force, deviceId } = await readJson(req)
    if (!validateLoadedState(state)) return send(res, 400, { error: 'invalid-state' })
    if (!force && !Number.isInteger(baseRevision)) return send(res, 400, { error: 'base-revision-required' })

    const clk = asClock(clock)
    const at = clk.iso()
    const dev = typeof deviceId === 'string' ? deviceId.slice(0, 64) : null
    const row = db.prepare('select state, revision, updated_at, device_id from saves where user_id=?').get(user.userId)

    let stateToStore = state
    let ignoredServerOwnedFields = false
    if (isServerProgressionEnabled(env)) {
      ignoredServerOwnedFields = true
      const base = row?.state ? JSON.parse(row.state) : createInitialState({ name: 'Seeker' })
      const nextPlayer = { ...(state.player || {}) }
      for (const field of SERVER_OWNED_PLAYER_FIELDS) {
        if (base.player && Object.prototype.hasOwnProperty.call(base.player, field)) {
          nextPlayer[field] = base.player[field]
        }
      }
      stateToStore = {
        ...state,
        player: nextPlayer,
        progress: {
          ...(base.progress || {}),
          // Client-owned progress fields:
          dailyPlans: state.progress?.dailyPlans ?? base.progress?.dailyPlans ?? {},
          reflections: state.progress?.reflections ?? base.progress?.reflections ?? [],
        },
      }
    }

    let changed

    if (!row) {
      changed = db.prepare('insert into saves(user_id,state,updated_at,revision,device_id) values(?,?,?,1,?) on conflict(user_id) do nothing')
        .run(user.userId, JSON.stringify(stateToStore), at, dev).changes
    } else if (force) {
      changed = db.prepare('update saves set state=?, updated_at=?, revision=revision+1, device_id=? where user_id=?')
        .run(JSON.stringify(stateToStore), at, dev, user.userId).changes
    } else {
      changed = db.prepare('update saves set state=?, updated_at=?, revision=revision+1, device_id=? where user_id=? and revision=?')
        .run(JSON.stringify(stateToStore), at, dev, user.userId, baseRevision).changes
    }

    if (!changed) {
      const cur = db.prepare('select revision, updated_at, device_id from saves where user_id=?').get(user.userId)
      return send(res, 409, { error: 'conflict', serverRevision: cur.revision, updatedAt: cur.updated_at, deviceId: cur.device_id })
    }

    const cur = db.prepare('select revision from saves where user_id=?').get(user.userId)
    return send(res, 200, { ok: true, updatedAt: at, revision: cur.revision, ...(ignoredServerOwnedFields ? { ignoredServerOwnedFields: true } : {}) })
  }

  return false
}
