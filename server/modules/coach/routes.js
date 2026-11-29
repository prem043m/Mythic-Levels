import { executeCoachQuery } from './providerChain.js'

export async function handleCoachRoute({
  req,
  res,
  route,
  user,
  db,
  clock,
  env = process.env,
  readJson,
  send,
  coachProvider = null,
}) {
  if (route !== 'POST /api/coach') return false

  if (!user.verifiedAt) {
    return send(res, 403, { error: 'email-not-verified' })
  }

  let body
  try {
    body = await readJson(req)
  } catch {
    return send(res, 400, { error: { code: 'INVALID_REQUEST', message: 'Invalid JSON request body.', requestId: res._requestId } })
  }

  const { question, gateId, stageId } = body || {}
  const q = String(question || '').trim().slice(0, 500)
  if (q.length < 3) {
    return send(res, 400, { error: { code: 'QUESTION_TOO_SHORT', message: 'Question must be at least 3 characters.', requestId: res._requestId } })
  }

  const result = await executeCoachQuery({
    db,
    userId: user.userId,
    question: q,
    gateId,
    stageId,
    env,
    clock,
    coachProvider,
  })

  return send(res, 200, {
    status: result.status,
    answer: result.answer,
    mode: result.mode,
    provider: result.provider,
    notice: result.notice,
    sources: result.sources,
  })
}
