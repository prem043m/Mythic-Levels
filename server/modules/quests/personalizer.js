import { scaleXp } from '@/services/progression/xp'

const SHADOW_PRACTICES = {
  distraction: {
    afternoonTitle: 'Single-Tab Counter-Practice',
    afternoonTask: 'Clear one external distraction before starting (phone in another room or notifications off) and hold 15 uninterrupted minutes on your craft.',
    eveningTitle: 'Attention Audit',
    eveningTask: 'Name the single pull that tried to fracture your attention today and what restored your focus.',
    label: 'Distraction',
  },
  procrastination: {
    afternoonTitle: 'Five-Minute Threshold',
    afternoonTask: 'Pick the task you have been postponing and start a 5-minute entry block with zero preparation rituals.',
    eveningTitle: 'Friction Debrief',
    eveningTask: 'Record the exact moment you hesitated today and the smallest step that broke inertia.',
    label: 'Procrastination',
  },
  'self-doubt': {
    afternoonTitle: 'Evidence Over Story',
    afternoonTask: 'Complete one concrete deliverable without checking for approval or rewriting the first draft.',
    eveningTitle: 'Quiet Proof',
    eveningTask: 'Write down one piece of objective evidence from today that countered self-doubt.',
    label: 'Self-doubt',
  },
  burnout: {
    afternoonTitle: 'Paced Recovery Block',
    afternoonTask: 'Work at 70% intensity for one focused block, then take a deliberate 5-minute screen-free reset.',
    eveningTitle: 'Energy Ledger',
    eveningTask: 'Note what replenished your energy today versus what drained it unnecessarily.',
    label: 'Burnout',
  },
  inconsistency: {
    afternoonTitle: 'Anchor Repetition',
    afternoonTask: 'Perform your core practice at your planned anchor cue—even a 10-minute minimum counts to keep the chain unbroken.',
    eveningTitle: 'Streak Check-In',
    eveningTask: 'Record what kept your rhythm intact today and set tomorrow’s exact cue.',
    label: 'Inconsistency',
  },
}

const PEAK_WINDOWS = {
  dawn: 'Dawn (early morning)',
  midday: 'Midday',
  dusk: 'Dusk (late afternoon)',
  night: 'Night',
}

function normalizeKey(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function buildWhyLine({ shadowLabel, primaryGoal, peakLabel }) {
  const parts = []
  if (shadowLabel) parts.push(`Shadow: ${shadowLabel}`)
  if (primaryGoal) parts.push(`Goal: ${primaryGoal}`)
  if (peakLabel && parts.length < 2) parts.push(`Peak: ${peakLabel}`)
  if (parts.length === 0) return 'Tailored to your active Gate and focus areas'
  return `Tailored to ${parts.join(' · ')}`
}

/**
 * Deterministic side-quest personalizer for Afternoon and Evening slots.
 * Never mutates canonical Gate stages.
 */
export function personalizeSideQuests({
  gate = null,
  stage = null,
  profile = {},
  difficulty = 'standard',
  duration = 25,
  dateKey = '',
} = {}) {
  const shadowKey = normalizeKey(profile?.shadow)
  const shadowSpec = SHADOW_PRACTICES[shadowKey] || null
  const primaryGoal = typeof profile?.primaryGoal === 'string' ? profile.primaryGoal.trim() : ''
  const peakKey = normalizeKey(profile?.peakHour)
  const peakLabel = PEAK_WINDOWS[peakKey] || ''

  const focusList = Array.isArray(profile?.focusAreas)
    ? profile.focusAreas.filter((f) => typeof f === 'string' && f.trim())
    : []
  const primaryAttr = focusList[0] || 'awareness'
  const secondaryAttr = focusList[1] || (primaryAttr === 'discipline' ? 'focus' : 'discipline')

  const afternoonAttrs = primaryAttr === secondaryAttr
    ? { [primaryAttr]: 2 }
    : { [primaryAttr]: 2, [secondaryAttr]: 1 }
  const eveningAttrs = { [secondaryAttr]: 1, wisdom: 1 }

  const afternoonBaseXp = 12
  const eveningBaseXp = 8
  const afternoonMinutes = Math.max(10, Math.round((Number(duration) || 25) * 0.4))

  const gateName = gate?.name || 'this Gate'
  const fallbackAfternoonTask = `Notice one live example of ${gateName}’s resistance in the wild. Do not lecture it. Record it later.`
  const fallbackEveningTask = stage?.prompt || gate?.days?.[6]?.prompt || 'What did today’s practice reveal?'

  const baseAfternoonTask = shadowSpec ? shadowSpec.afternoonTask : fallbackAfternoonTask
  const afternoonTaskParts = [baseAfternoonTask]
  if (primaryGoal) {
    afternoonTaskParts.push(`Apply this directly to "${primaryGoal}".`)
  }
  if (peakLabel) {
    afternoonTaskParts.push(`Best window: ${peakLabel}.`)
  }

  const baseEveningTask = shadowSpec ? shadowSpec.eveningTask : fallbackEveningTask
  const eveningTask = primaryGoal
    ? `${baseEveningTask} Connect one insight back to "${primaryGoal}".`
    : baseEveningTask

  const whyThisQuest = buildWhyLine({
    shadowLabel: shadowSpec?.label || '',
    primaryGoal,
    peakLabel,
  })

  return {
    dateKey,
    afternoon: {
      title: shadowSpec ? shadowSpec.afternoonTitle : 'Secondary Quest',
      task: afternoonTaskParts.join(' '),
      minutes: afternoonMinutes,
      kind: 'secondary',
      source: 'personalized',
      whyThisQuest,
      windowHint: peakLabel || null,
      rewards: {
        xp: scaleXp(afternoonBaseXp, difficulty),
        ap: 3,
        dp: 2,
      },
      attributes: afternoonAttrs,
    },
    evening: {
      title: shadowSpec ? shadowSpec.eveningTitle : 'Reflection',
      task: eveningTask,
      minutes: 10,
      kind: 'reflection',
      source: 'personalized',
      whyThisQuest,
      windowHint: peakLabel || null,
      rewards: {
        xp: scaleXp(eveningBaseXp, difficulty),
        ap: 2,
        mp: 2,
      },
      attributes: eveningAttrs,
    },
  }
}
