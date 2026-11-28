import { search } from '../../coach/retriever.js'
import { getProvider } from '../../coach/provider.js'

export async function handleCoachRoute({
  req,
  res,
  route,
  user,
  readJson,
  send,
  coachProvider = null,
}) {
  if (route !== 'POST /api/coach') return false

  if (!user.verifiedAt) return send(res, 403, { error: 'email-not-verified' })
  const { question, gateId } = await readJson(req)
  const q = String(question || '').trim().slice(0, 500)
  if (q.length < 3) return send(res, 400, { error: 'question-too-short' })
  const provider = coachProvider || getProvider()
  return send(res, 200, {
    ...(await provider.answer({ question: q, passages: search(q, { gateId }), context: { gateId } })),
    provider: provider.name,
  })
}
