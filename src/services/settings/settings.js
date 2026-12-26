import { DIFFICULTY } from '@/config/constants'

export const DAY_IDS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

const VALID_BACKDROP = new Set(['off', 'subtle', 'vivid'])
const VALID_AURA = new Set(['auto', 'ember', 'jade', 'celestial'])
const VALID_GLASS = new Set(['solid', 'frosted', 'translucent'])
const VALID_MOTION = new Set(['full', 'reduced'])
const VALID_DENSITY = new Set(['comfortable', 'compact'])
const VALID_PROGRESS_DISPLAY = new Set(['exact', 'percent', 'both'])
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** Pure: returns a new state with validated settings changes applied. Invalid values are ignored. */
export function applySettings(state, patch) {
  const s = { ...state.settings }
  if (Object.prototype.hasOwnProperty.call(DIFFICULTY, patch.difficulty)) s.difficulty = patch.difficulty
  if (patch.dailyDuration !== undefined) {
    const n = Math.round(Number(patch.dailyDuration))
    if (n >= 10 && n <= 120) s.dailyDuration = n
  }
  if (Array.isArray(patch.availableDays)) {
    const days = DAY_IDS.filter((d) => patch.availableDays.includes(d))
    if (days.length) s.availableDays = days
  }
  if (patch.reminders !== undefined) s.reminders = Boolean(patch.reminders)
  if (TIME_RE.test(patch.reminderTime || '')) s.reminderTime = patch.reminderTime
  if (patch.soundEnabled !== undefined) s.soundEnabled = Boolean(patch.soundEnabled)
  if (patch.showDiagnostics !== undefined) s.showDiagnostics = Boolean(patch.showDiagnostics)
  if (patch.semanticAdvisory !== undefined) s.semanticAdvisory = Boolean(patch.semanticAdvisory)

  if (VALID_BACKDROP.has(patch.backdropIntensity)) s.backdropIntensity = patch.backdropIntensity
  if (VALID_AURA.has(patch.auraTheme)) s.auraTheme = patch.auraTheme
  if (VALID_GLASS.has(patch.glassTransparency)) s.glassTransparency = patch.glassTransparency
  if (VALID_MOTION.has(patch.motionMode)) s.motionMode = patch.motionMode
  if (patch.soundEffects !== undefined) s.soundEffects = Boolean(patch.soundEffects)
  if (patch.timerBell !== undefined) s.timerBell = Boolean(patch.timerBell)
  if (VALID_DENSITY.has(patch.cardDensity)) s.cardDensity = patch.cardDensity
  if (VALID_PROGRESS_DISPLAY.has(patch.progressDisplay)) s.progressDisplay = patch.progressDisplay
  if (patch.deadlineWarning !== undefined) s.deadlineWarning = Boolean(patch.deadlineWarning)
  if (patch.streakAlert !== undefined) s.streakAlert = Boolean(patch.streakAlert)
  if (patch.penaltySystem !== undefined) s.penaltySystem = Boolean(patch.penaltySystem)
  if (patch.strictGateVerification !== undefined) s.strictGateVerification = Boolean(patch.strictGateVerification)
  if (patch.autoPlanTomorrow !== undefined) s.autoPlanTomorrow = Boolean(patch.autoPlanTomorrow)
  if (TIME_RE.test(patch.dayResetTime || '')) s.dayResetTime = patch.dayResetTime

  return { ...state, settings: s }
}

export function isAvailableOn(settings, date = new Date()) {
  return settings.availableDays.includes(DAY_IDS[(date.getDay() + 6) % 7])
}
