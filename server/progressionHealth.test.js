import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from './db.js'
import { getProgressionHealth } from './modules/progression/service.js'
import { registerUser, markVerified } from './auth.js'

test('progression health returns sanitized evaluator and questGenerator status without leaking dev flags or keys', async () => {
  const db = openDb(':memory:')
  try {
    const reg = registerUser(db, 'health_user', 'StrongPassword123!', 'health@dev.local')
    markVerified(db, reg.userId)
    db.prepare('insert into user_settings(user_id, semantic_consent, coach_ai_consent, updated_at) values(?, 1, 1, ?)').run(
      reg.userId,
      new Date().toISOString(),
    )

    const liveRes = await getProgressionHealth({
      db,
      userId: reg.userId,
      env: { SEMANTIC_REWARDS: '1', GEMINI_API_KEY: 'secret-test-key' },
      approvalOverride: true,
      ping: true,
      getSemanticProvider: () => ({
        async ping() {
          return true
        },
      }),
    })

    assert.equal(liveRes.aiStatus.evaluator.status, 'live')
    assert.equal(liveRes.aiStatus.evaluator.label, 'Gemini Live')
    assert.equal(liveRes.ping.ok, true)
    assert.ok(liveRes.ping.latencyMs >= 1)

    const serialized = JSON.stringify(liveRes)
    assert.equal(serialized.includes('secret-test-key'), false)
    assert.equal(serialized.includes('SEMANTIC_REWARDS'), false)
    assert.equal(serialized.includes('D-14'), false)
    assert.equal(serialized.includes('Judge v2'), false)

    const fallbackRes = await getProgressionHealth({
      db,
      userId: reg.userId,
      env: { SEMANTIC_REWARDS: '0', GEMINI_API_KEY: '' },
      approvalOverride: true,
      ping: true,
    })

    assert.equal(fallbackRes.aiStatus.evaluator.status, 'fallback')
    assert.equal(fallbackRes.aiStatus.evaluator.label, 'Structured Check')
    assert.equal(fallbackRes.ping.ok, false)
    assert.equal(fallbackRes.ping.errorCode, 'NOT_CONFIGURED')
  } finally {
    db.close()
  }
})
