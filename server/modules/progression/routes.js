import {
  acceptDailyQuestServer,
  completeDailyQuestServer,
  getProgressionHealth,
  getProgressionToday,
  restartDailyQuestServer,
  submitStageServer,
} from './service.js'

export async function handleProgressionRoute({
  req,
  res,
  route,
  user,
  db,
  clock,
  env = process.env,
  delivery = null,
  getSemanticProvider = null,
  approvalOverride = null,
  readJson,
  send,
}) {
  if (route === 'GET /api/progression/health') {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const ping = url.searchParams.get('ping') === '1'
    const health = await getProgressionHealth({
      db,
      userId: user.userId,
      env,
      getSemanticProvider,
      approvalOverride,
      ping,
    })
    return send(res, 200, health)
  }

  if (route === 'GET /api/progression/today') {
    const today = getProgressionToday({ db, userId: user.userId, clock, env })
    return send(res, 200, today)
  }

  if (route === 'POST /api/progression/stage-submissions') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return send(res, 400, { error: 'invalid-request' })
    }
    const idempotencyKey = req.headers['idempotency-key']
    const result = await submitStageServer({
      db,
      userId: user.userId,
      idempotencyKey,
      body,
      clock,
      env,
      delivery,
      getSemanticProvider,
      approvalOverride,
    })
    return send(res, result.status, result.body)
  }

  if (route === 'POST /api/progression/quests/accept') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return send(res, 400, { error: 'invalid-request' })
    }
    const idempotencyKey = req.headers['idempotency-key']
    const result = acceptDailyQuestServer({
      db,
      userId: user.userId,
      idempotencyKey,
      body,
      clock,
    })
    return send(res, result.status, result.body)
  }

  if (route === 'POST /api/progression/quests/restart') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return send(res, 400, { error: 'invalid-request' })
    }
    const idempotencyKey = req.headers['idempotency-key']
    const result = restartDailyQuestServer({
      db,
      userId: user.userId,
      idempotencyKey,
      body,
      clock,
    })
    return send(res, result.status, result.body)
  }

  if (route === 'POST /api/progression/quests/complete') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return send(res, 400, { error: 'invalid-request' })
    }
    const idempotencyKey = req.headers['idempotency-key']
    const result = completeDailyQuestServer({
      db,
      userId: user.userId,
      idempotencyKey,
      body,
      clock,
    })
    return send(res, result.status, result.body)
  }

  return false
}
