import { ATTRIBUTE_IDS } from '@/config/constants'
import { createId } from '@/utils/ids'

export function emptyAttributes() {
  return ATTRIBUTE_IDS.reduce((acc, id) => {
    acc[id] = 0
    return acc
  }, {})
}

export function createPlayer(input) {
  const now = new Date().toISOString()
  return {
    id: createId('player'),
    name: input.name.trim(),
    title: (input.title || 'The Human').trim(),
    createdAt: now,
    currentArcana: 'beast',
    currentGate: 1,
    xp: 0,
    mp: 0,
    sp: 0,
    ap: 0,
    dp: 0,
    kp: 0,
    cp: 0,
    attributes: emptyAttributes(),
    attributeHistory: [{ at: now, attributes: emptyAttributes() }],
    achievements: [],
    titles: ['The Awakening'],
    avatar: input.avatar || 'lantern',
    primaryGoal: input.primaryGoal || '',
    currentRoutine: input.currentRoutine || '',
    improveAreas: input.improveAreas || [],
  }
}

export function createProfile(input = {}) {
  const sigil = input.sigil || input.avatar || 'lantern'
  const focusAreas = Array.isArray(input.focusAreas)
    ? input.focusAreas
    : Array.isArray(input.improveAreas)
      ? input.improveAreas
      : []
  return {
    sigil,
    primaryGoal: String(input.primaryGoal || '').trim().slice(0, 300),
    focusAreas,
    difficulty: input.difficulty || 'standard',
    minutesPerDay: Number(input.minutesPerDay ?? input.dailyDuration) || 25,
    shadow: String(input.shadow || '').trim().slice(0, 60),
    peakHour: input.peakHour || 'dawn',
    oath: String(input.oath || '').trim().slice(0, 200),
  }
}

export function createSettings(input = {}) {
  return {
    difficulty: input.difficulty || 'standard',
    dailyDuration: Number(input.dailyDuration) || 25,
    availableDays: input.availableDays?.length
      ? input.availableDays
      : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
    reminders: Boolean(input.reminders),
    ...(input.reminderTime ? { reminderTime: input.reminderTime } : {}),
    masteryThreshold: 0.7,
    soundEnabled: false,
    awakeningComplete: false,
    ceremonySkipped: false,
  }
}

export function createProgress() {
  return {
    gates: {},
    questsCompleted: 0,
    knowledgeQuests: 0,
    listeningPractices: 0,
    observationQuests: 0,
    longestFocusMinutes: 0,
    practiceMinutes: 0,
    reflections: [],
    events: [],
    history: [],
    dailyPlans: {},
    streak: {
      current: 0,
      longest: 0,
      lastActiveDate: null,
      interrupted: false,
    },
    missedThenReturned: false,
  }
}

export function createGateProgress(gateId) {
  return {
    gateId,
    unlocked: true,
    startedAt: null,
    completedAt: null,
    days: {},
    bossCompletedAt: null,
    mp: 0,
  }
}
