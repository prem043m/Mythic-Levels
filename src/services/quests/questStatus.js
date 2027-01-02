import { getQuest } from '@/data/catalog'
import { scaleXp } from '@/services/progression/xp'

export const QUEST_STATUS_META = Object.freeze({
  pending: { label: 'Ready', tone: 'neutral' },
  suggested: { label: 'Ready', tone: 'neutral' },
  active: { label: 'Active', tone: 'accent' },
  completed: { label: 'Completed', tone: 'success' },
  overdue: { label: 'Overdue', tone: 'danger' },
  lapsed: { label: 'Lapsed', tone: 'neutral' },
  're-entry': { label: 'Re-entry', tone: 'accent' },
  failed: { label: 'Missed', tone: 'danger' },
})

export const QUEST_COPY = Object.freeze({
  tooShort: 'Take a little more time with this practice. You can complete it once the minimum sitting time is reached.',
  lapsed: 'Yesterday’s practice closed without penalty. Nothing you earned was lost — restart gently whenever you are ready.',
  reEntry: 'A gentle restart is ready. Accept when you want to begin today’s step.',
  overdue: 'The planned window has passed. Take the time you need — there is no penalty.',
  rewardPendingApproval: 'Completes with no XP reward yet (side-quest rewards await owner approval).',
})

const SLOT_TYPE_META = Object.freeze({
  main: { tag: 'Main Quest', rarity: 'primary' },
  boss: { tag: 'Boss Trial', rarity: 'epic' },
  secondary: { tag: 'Side Quest', rarity: 'secondary' },
  reflection: { tag: 'Reflection', rarity: 'calm' },
})

export function getSlotTypeMeta(kind) {
  return SLOT_TYPE_META[kind] || SLOT_TYPE_META.secondary
}

export function resolveQuestRewards(slot, gate, difficulty = 'standard') {
  if (!slot) return { xp: 0, attributes: {} }
  const catalogEntry = gate && slot.id ? getQuest(gate.id, slot.id) : null
  const rawRewards = slot.rewards || catalogEntry?.quest?.rewards || null
  const rawAttrs = slot.attributes || catalogEntry?.quest?.attributes || {}
  const baseXp = Number(rawRewards?.xp) || 0
  return {
    xp: baseXp > 0 ? scaleXp(baseXp, difficulty) : 0,
    attributes: rawAttrs && typeof rawAttrs === 'object' ? rawAttrs : {},
  }
}

export function isGateVerifiedQuest(slotItem, slotKey = null) {
  if (!slotItem) return false
  return Boolean(
    slotKey === 'morning'
    || slotItem.kind === 'main'
    || slotItem.kind === 'boss'
    || slotItem.stageId
    || slotItem.gateId,
  )
}

export function isCanonicalQuestCompleted(slot, gate, game) {
  if (!slot || !gate || !game?.progress?.gates) return false
  const record = game.progress.gates[gate.id]
  if (!record) return false
  if (slot.kind === 'boss') return Boolean(record.bossCompletedAt)
  if (slot.kind === 'main' && slot.id) {
    const found = getQuest(gate.id, slot.id)
    if (found?.kind === 'day' && found.quest?.day) {
      return Boolean(record.days?.[found.quest.day]?.completedAt)
    }
  }
  return false
}

/**
 * Pure quest status resolver supporting current local/commitment state
 * as well as upcoming backend fields (status, deadlineAt, timeLimitMinutes, atRisk, overdue, penalty).
 */
export function resolveQuestStatus(slot, {
  slotKey = null,
  nowMs = Date.now(),
  localCompleted = false,
  canonicalCompleted = false,
  timerState = null,
  commitment = null,
} = {}) {
  if (!slot) {
    return {
      status: 'pending',
      remainingMs: null,
      totalMs: null,
      atRisk: false,
      overdue: false,
      penalty: null,
      isCanonicalCompleted: false,
    }
  }

  const gateVerified = isGateVerifiedQuest(slot, slotKey)
  const penalty = slot.penalty && typeof slot.penalty === 'object' ? slot.penalty : null
  if (slot.status === 'failed' || (penalty && !canonicalCompleted && (gateVerified || !localCompleted))) {
    return {
      status: 'failed',
      remainingMs: 0,
      totalMs: null,
      atRisk: false,
      overdue: true,
      penalty: penalty || { reason: 'Quest window expired before completion.' },
      isCanonicalCompleted: false,
    }
  }

  if (slot.status === 'lapsed') {
    return {
      status: 'lapsed',
      remainingMs: 0,
      totalMs: null,
      atRisk: false,
      overdue: false,
      penalty: null,
      isCanonicalCompleted: false,
    }
  }

  if (slot.status === 're-entry') {
    return {
      status: 're-entry',
      remainingMs: null,
      totalMs: (Number(slot.durationMinutes) || Number(slot.minutes) || 0) * 60 * 1000 || null,
      atRisk: false,
      overdue: false,
      penalty: null,
      isCanonicalCompleted: false,
    }
  }

  const isCompleted = gateVerified
    ? Boolean(canonicalCompleted || slot.status === 'completed')
    : Boolean(slot.status === 'completed' || localCompleted || canonicalCompleted)

  if (isCompleted) {
    return {
      status: 'completed',
      remainingMs: 0,
      totalMs: null,
      atRisk: false,
      overdue: false,
      penalty: null,
      isCanonicalCompleted: Boolean(canonicalCompleted),
    }
  }

  const deadlineSource = slot.deadlineAt || commitment?.deadlineAt || null
  const deadlineMs = deadlineSource ? new Date(deadlineSource).getTime() : null
  const limitMinutes = Number(slot.timeLimitMinutes) || Number(slot.minutes) || 0

  let remainingMs = null
  let totalMs = limitMinutes > 0 ? limitMinutes * 60 * 1000 : null

  if (typeof timerState?.startedAt === 'number') {
    const durationMs = (Number(timerState.durationMinutes) || limitMinutes || 15) * 60 * 1000
    totalMs = durationMs
    remainingMs = timerState.startedAt + durationMs - nowMs
  } else if (Number.isFinite(deadlineMs)) {
    remainingMs = deadlineMs - nowMs
    const startedSource = slot.startedAt || commitment?.acceptedAt || null
    if (startedSource) {
      const startMs = new Date(startedSource).getTime()
      if (Number.isFinite(startMs) && deadlineMs > startMs) {
        totalMs = deadlineMs - startMs
      }
    }
  }

  const overdue = Boolean(slot.overdue || slot.status === 'overdue' || (remainingMs !== null && remainingMs <= 0))
  if (overdue) {
    return {
      status: 'overdue',
      remainingMs: remainingMs !== null ? Math.max(0, remainingMs) : 0,
      totalMs,
      atRisk: true,
      overdue: true,
      penalty: null,
      isCanonicalCompleted: false,
    }
  }

  const atRisk = Boolean(
    slot.atRisk
    || (remainingMs !== null && remainingMs > 0 && remainingMs <= 5 * 60 * 1000),
  )

  if (slot.status === 'active' || typeof timerState?.startedAt === 'number') {
    return {
      status: 'active',
      remainingMs,
      totalMs,
      atRisk,
      overdue: false,
      penalty: null,
      isCanonicalCompleted: false,
    }
  }

  return {
    status: 'pending',
    remainingMs,
    totalMs,
    atRisk,
    overdue: false,
    penalty: null,
    isCanonicalCompleted: false,
  }
}

export function formatCountdown(ms) {
  if (ms === null || !Number.isFinite(ms)) return null
  const clamped = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(clamped / 3600)
  const mins = Math.floor((clamped % 3600) / 60)
  const secs = clamped % 60
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function msUntilEndOfDay(now = new Date()) {
  const end = new Date(now)
  end.setHours(23, 59, 59, 999)
  return Math.max(0, end.getTime() - now.getTime())
}

export const QUEST_TIMERS_KEY = 'mythic-levels:quest-timers'

export function loadQuestTimers(dateKey) {
  if (typeof window === 'undefined' || !dateKey) return {}
  try {
    const raw = window.localStorage.getItem(QUEST_TIMERS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const active = {}
    let pruned = false
    for (const [key, entry] of Object.entries(parsed)) {
      if (
        entry
        && typeof entry.startedAt === 'number'
        && typeof entry.durationMinutes === 'number'
        && entry.dateKey === dateKey
      ) {
        active[key] = entry
      } else {
        pruned = true
      }
    }
    if (pruned) {
      if (Object.keys(active).length > 0) {
        window.localStorage.setItem(QUEST_TIMERS_KEY, JSON.stringify(active))
      } else {
        window.localStorage.removeItem(QUEST_TIMERS_KEY)
      }
    }
    return active
  } catch {
    return {}
  }
}

export function saveQuestTimers(timers, dateKey) {
  if (typeof window === 'undefined') return
  try {
    const clean = {}
    for (const [key, entry] of Object.entries(timers || {})) {
      if (
        entry
        && typeof entry.startedAt === 'number'
        && typeof entry.durationMinutes === 'number'
        && (!dateKey || entry.dateKey === dateKey)
      ) {
        clean[key] = entry
      }
    }
    if (Object.keys(clean).length > 0) {
      window.localStorage.setItem(QUEST_TIMERS_KEY, JSON.stringify(clean))
    } else {
      window.localStorage.removeItem(QUEST_TIMERS_KEY)
    }
  } catch {
    /* ignore storage errors */
  }
}

export function clearQuestTimers() {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(QUEST_TIMERS_KEY)
  } catch {
    /* ignore */
  }
}
