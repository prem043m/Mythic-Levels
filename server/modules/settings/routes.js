import { asClock } from '../../platform/clock.js'

const DEFAULT_TIME_ZONE = 'Asia/Kolkata'

function canonicalTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 100) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

export async function handleSettingsRoute({
  req,
  res,
  route,
  user,
  db,
  clock,
  readJson,
  send,
}) {
  if (route !== 'GET /api/settings' && route !== 'PUT /api/settings') return false

  if (!user) {
    return send(res, 401, {
      error: { code: 'UNAUTHORIZED', message: 'Authentication required.', requestId: res._requestId },
    })
  }

  const clk = asClock(clock)

  if (route === 'GET /api/settings') {
    const row = db.prepare('select coach_ai_consent, semantic_consent, time_zone from user_settings where user_id=?').get(user.userId)
    return send(res, 200, {
      coachAiConsent: Boolean(row?.coach_ai_consent),
      semanticConsent: Boolean(row?.semantic_consent),
      timeZone: row?.time_zone || DEFAULT_TIME_ZONE,
    })
  }

  if (route === 'PUT /api/settings') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return send(res, 400, {
        error: { code: 'INVALID_REQUEST', message: 'Invalid JSON request body.', requestId: res._requestId },
      })
    }

    const existing = db.prepare('select coach_ai_consent, semantic_consent, time_zone from user_settings where user_id=?').get(user.userId)
    const coachAiConsent = body?.coachAiConsent !== undefined ? (body.coachAiConsent ? 1 : 0) : (existing?.coach_ai_consent || 0)
    const semanticConsent = body?.semanticConsent !== undefined ? (body.semanticConsent ? 1 : 0) : (existing?.semantic_consent || 0)
    let timeZone = existing?.time_zone || DEFAULT_TIME_ZONE
    if (body?.timeZone !== undefined) {
      const parsedTz = canonicalTimeZone(body.timeZone)
      if (!parsedTz) {
        return send(res, 400, {
          error: { code: 'INVALID_TIMEZONE', message: 'Invalid IANA timeZone.', requestId: res._requestId },
        })
      }
      timeZone = parsedTz
    }
    const nowIso = clk.iso()

    db.prepare(`
      insert into user_settings(user_id, coach_ai_consent, semantic_consent, time_zone, updated_at)
      values(?, ?, ?, ?, ?)
      on conflict(user_id) do update set
        coach_ai_consent=excluded.coach_ai_consent,
        semantic_consent=excluded.semantic_consent,
        time_zone=excluded.time_zone,
        updated_at=excluded.updated_at
    `).run(user.userId, coachAiConsent, semanticConsent, timeZone, nowIso)

    return send(res, 200, {
      ok: true,
      coachAiConsent: Boolean(coachAiConsent),
      semanticConsent: Boolean(semanticConsent),
      timeZone,
    })
  }

  return false
}
