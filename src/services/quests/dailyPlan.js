import { getGateByPosition } from '@/data/catalog'
import { todayKey, addDays } from '@/utils/dates'
import { personalizeSideQuests } from '../../../server/modules/quests/personalizer.js'

export function generateDailyPlan(state, dateKey = todayKey()) {
  const existing = state.progress.dailyPlans[dateKey]
  const gate = getGateByPosition(state.player.currentArcana, state.player.currentGate)
  const record = state.progress.gates[gate.id] || { days: {} }
  const nextDay = gate.days.find((day) => !record.days[day.day]?.completedAt)
  const duration = state.settings.dailyDuration || 25

  const profile = {
    ...(state.profile || {}),
    primaryGoal: state.profile?.primaryGoal || state.player?.primaryGoal || '',
    sigil: state.profile?.sigil || state.player?.avatar || '',
  }
  const sideQuests = personalizeSideQuests({
    gate,
    stage: nextDay || gate.days[6],
    profile,
    difficulty: state.settings?.difficulty || 'standard',
    duration,
    dateKey,
  })

  if (existing) {
    const afternoon = existing.afternoon && !existing.afternoon.completedAt && existing.afternoon.source !== 'personalized'
      ? sideQuests.afternoon
      : existing.afternoon
    const evening = existing.evening && !existing.evening.completedAt && existing.evening.source !== 'personalized'
      ? sideQuests.evening
      : existing.evening
    if (afternoon !== existing.afternoon || evening !== existing.evening) {
      return { ...existing, afternoon, evening }
    }
    return existing
  }

  const main = nextDay
    ? {
        id: nextDay.id,
        title: `Day ${nextDay.day} — ${nextDay.title}`,
        task: nextDay.task,
        minutes: Math.min(duration, nextDay.durationMinutes),
        kind: 'main',
      }
    : record.bossCompletedAt
      ? null
      : {
          id: gate.bossTrial.id,
          title: gate.bossTrial.title,
          task: gate.bossTrial.description,
          minutes: Math.min(Math.max(duration, 40), gate.bossTrial.durationMinutes),
          kind: 'boss',
        }

  return {
    dateKey,
    morning: main,
    afternoon: sideQuests.afternoon,
    evening: sideQuests.evening,
  }
}

export function defaultTomorrowDraft(state) {
  return generateDailyPlan(state, addDays(todayKey(), 1))
}
