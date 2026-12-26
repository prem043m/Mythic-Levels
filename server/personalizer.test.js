import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getGateById } from '@/data/catalog'
import { personalizeSideQuests } from './modules/quests/personalizer.js'

test('personalizer: changing shadow or primaryGoal changes side quests and whyThisQuest without mutating canonical Gate', () => {
  const gate = getGateById('beast-01')
  const stage = gate.days[0]
  const originalTask = stage.task

  const distractionPlan = personalizeSideQuests({
    gate,
    stage,
    profile: {
      shadow: 'Distraction',
      primaryGoal: 'Deep Work',
      focusAreas: ['focus', 'discipline'],
      peakHour: 'Dawn',
    },
    difficulty: 'standard',
    duration: 30,
    dateKey: '2026-12-26',
  })

  const procrastinationPlan = personalizeSideQuests({
    gate,
    stage,
    profile: {
      shadow: 'Procrastination',
      primaryGoal: 'Ship daily',
      focusAreas: ['discipline', 'awareness'],
      peakHour: 'Dusk',
    },
    difficulty: 'standard',
    duration: 30,
    dateKey: '2026-12-26',
  })

  assert.equal(distractionPlan.afternoon.source, 'personalized')
  assert.equal(distractionPlan.evening.source, 'personalized')
  assert.match(distractionPlan.afternoon.whyThisQuest, /Shadow: Distraction/)
  assert.match(distractionPlan.afternoon.whyThisQuest, /Goal: Deep Work/)
  assert.match(distractionPlan.afternoon.task, /Deep Work/)
  assert.match(distractionPlan.afternoon.task, /Dawn/)

  assert.notEqual(distractionPlan.afternoon.title, procrastinationPlan.afternoon.title)
  assert.notEqual(distractionPlan.afternoon.task, procrastinationPlan.afternoon.task)
  assert.match(procrastinationPlan.afternoon.whyThisQuest, /Shadow: Procrastination/)
  assert.match(procrastinationPlan.afternoon.whyThisQuest, /Goal: Ship daily/)

  // Canonical Gate stage remains untouched
  assert.equal(stage.task, originalTask)
})
