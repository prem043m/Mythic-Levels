import { renderConsoleHtml } from './ui.js'
import { getDevDb, cleanupUser } from './devDb.js'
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

  // Delete single session: DELETE /__dev/api/sessions/:id
  const deleteSessionMatch = url.pathname.match(/^\/__dev\/api\/sessions\/(\d+)$/)
  if (deleteSessionMatch && req.method === 'DELETE') {
    const userId = Number(deleteSessionMatch[1])
    cleanupUser(db, userId)
    return send(res, 200, { ok: true, deletedUserId: userId })
  }

  // Delete all sessions: DELETE /__dev/api/sessions
  if (url.pathname === '/__dev/api/sessions' && req.method === 'DELETE') {
    const rows = db.prepare('select user_id from dev_sessions').all()
    for (const r of rows) {
      cleanupUser(db, r.user_id)
    }
    return send(res, 200, { ok: true, count: rows.length })
  }

  // Console Sessions List / Create
  if (url.pathname === '/__dev/api/sessions') {
    if (req.method === 'GET') {
      const now = Date.now()
      const rows = db.prepare(`
        select u.id, u.username, u.email, u.verified_at, ds.created_at, ds.token_plain,
               t.expires_at
        from dev_sessions ds
        join users u on u.id = ds.user_id
        left join tokens t on t.user_id = u.id
        order by ds.created_at desc
      `).all()

      return send(res, 200, {
        sessions: rows.map((r) => {
          let tokenStatus = 'none'
          if (r.expires_at) {
            tokenStatus = Date.parse(r.expires_at) > now ? 'valid' : 'expired'
          }
          return {
            userId: r.id,
            username: r.username,
            email: r.email,
            createdAt: r.created_at,
            verified: Boolean(r.verified_at),
            tokenStatus,
            token: r.token_plain || '',
          }
        }),
      })
    }
    if (req.method === 'POST') {
      const suffix = Math.floor(Math.random() * 10000)
      const username = `dev_tester_${suffix}`
      const email = `${username}@dev.local`
      const registered = registerUser(db, username, 'password123!', email)
      markVerified(db, registered.userId)
      const token = issueToken(db, registered.userId, 86400)
      const createdAt = new Date().toISOString()
      db.prepare('insert into dev_sessions(user_id, created_at, token_plain) values(?, ?, ?)')
        .run(registered.userId, createdAt, token)

      return send(res, 200, {
        userId: registered.userId,
        username,
        email,
        createdAt,
        verified: true,
        tokenStatus: 'valid',
        token,
      })
    }
  }

  // Console Scenario Runner
  if (url.pathname === '/__dev/api/run-scenario' && req.method === 'POST') {
    const body = await readJson(req)
    const result = await runScenario(body.scenarioId, { clock })
    return send(res, 200, result)
  }

  // Console Explorer Send Proxy
  if (url.pathname === '/__dev/api/explorer/send' && req.method === 'POST') {
    const body = await readJson(req)
    const host = req.headers.host || '127.0.0.1:8787'
    const targetUrl = `http://${host}${body.path}`
    const started = Date.now()
    try {
      const upstreamRes = await fetch(targetUrl, {
        method: body.method || 'GET',
        headers: {
          ...(body.body ? { 'content-type': 'application/json' } : {}),
          ...(body.headers || {}),
        },
        body: body.body ? JSON.stringify(body.body) : undefined,
      })
      const latencyMs = Date.now() - started
      const requestId = upstreamRes.headers.get('x-request-id')
      const errorCode = upstreamRes.headers.get('x-error-code')
      let respBody
      try {
        respBody = await upstreamRes.json()
      } catch {
        respBody = await upstreamRes.text()
      }

      return send(res, 200, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        latencyMs,
        requestId,
        errorCode,
        headers: Object.fromEntries(upstreamRes.headers.entries()),
        body: respBody,
      })
    } catch (err) {
      return send(res, 500, {
        status: 0,
        error: 'EXECUTION_FAILED',
        message: err.message,
      })
    }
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
