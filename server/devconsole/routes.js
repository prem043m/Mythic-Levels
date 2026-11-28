import { renderConsoleHtml } from './ui.js'
import { getDevDb } from './devDb.js'
import { runScenario } from './scenarios.js'
import { registerUser, issueToken, markVerified } from '../auth.js'

function isLocalhost(req) {
  const ip = req.socket?.remoteAddress || ''
  const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
  return isLoopback
}

export function isDevConsoleEnabled(env = process.env) {
  return env.DEV_CONSOLE === '1' && env.NODE_ENV !== 'production'
}

export async function handleDevConsoleRoute({
  req,
  res,
  url,
  env = process.env,
  devDb = null,
  manifest = null,
  clock = null,
  readJson,
  send,
}) {
  if (!url.pathname.startsWith('/__dev')) return false

  // Safety gate 1: Disabled in production or if DEV_CONSOLE !== '1'
  if (!isDevConsoleEnabled(env)) {
    return send(res, 404, { error: 'not-found' })
  }

  // Safety gate 2: Localhost only
  if (!isLocalhost(req)) {
    return send(res, 403, { error: 'forbidden' })
  }

  const db = devDb || getDevDb(env.DEV_DB_PATH || ':memory:')

  // Serve Console UI
  if (url.pathname === '/__dev' || url.pathname === '/__dev/') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(renderConsoleHtml())
    return true
  }

  // Console Manifest API
  if (url.pathname === '/__dev/api/manifest') {
    return send(res, 200, manifest || { endpoints: [] })
  }

  // Console Health API - Flags only, never keys
  if (url.pathname === '/__dev/api/health') {
    const migrationsCount = db.prepare('select count(*) as count from schema_migrations').get()?.count || 0
    const geminiKey = env.GEMINI_API_KEY
    const geminiConfigured = Boolean(typeof geminiKey === 'string' && geminiKey.trim())
    const geminiModel = env.GEMINI_MODEL || 'gemini-3.5-flash-lite'

    return send(res, 200, {
      status: 'ok',
      database: env.DEV_DB_PATH ? 'file' : ':memory:',
      migrationsApplied: migrationsCount,
      geminiConfigured,
      geminiModel,
      emailTransport: env.MAIL_TRANSPORT || 'console-log / simulated',
    })
  }

  // Console Sessions List
  if (url.pathname === '/__dev/api/sessions') {
    if (req.method === 'GET') {
      const rows = db.prepare('select u.id, u.username, u.email, t.hash as token_prefix from users u left join tokens t on t.user_id = u.id order by u.id desc limit 10').all()
      return send(res, 200, {
        sessions: rows.map((r) => ({
          userId: r.id,
          username: r.username,
          email: r.email,
          token: r.token_prefix ? `dev_session_token_${r.id}` : '',
        })),
      })
    }
    if (req.method === 'POST') {
      const suffix = Math.floor(Math.random() * 10000)
      const username = `dev_tester_${suffix}`
      const email = `${username}@dev.local`
      const registered = registerUser(db, username, 'password123!', email)
      markVerified(db, registered.userId)
      const token = issueToken(db, registered.userId, 86400)
      return send(res, 200, {
        userId: registered.userId,
        username,
        email,
        token,
      })
    }
  }

  // Console Scenario Runner
  if (url.pathname === '/__dev/api/run-scenario' && req.method === 'POST') {
    const body = await readJson(req)
    const result = await runScenario(body.scenarioId, { db, clock })
    return send(res, 200, result)
  }

  // Console Manual Checklist
  if (url.pathname === '/__dev/api/checklist') {
    if (req.method === 'GET') {
      const items = db.prepare('select * from dev_manual_checklist order by category, id').all()
      return send(res, 200, {
        items: items.map((i) => ({
          id: i.id,
          category: i.category,
          title: i.title,
          description: i.description,
          checked: Boolean(i.checked),
          checkedAt: i.checked_at,
          notes: i.notes,
        })),
      })
    }
    if (req.method === 'POST') {
      const body = await readJson(req)
      const checked = body.checked ? 1 : 0
      const checkedAt = checked ? new Date().toISOString() : null
      db.prepare('update dev_manual_checklist set checked=?, checked_at=? where id=?').run(checked, checkedAt, body.id)
      return send(res, 200, { ok: true, id: body.id, checked })
    }
  }

  return send(res, 404, { error: 'not-found' })
}
