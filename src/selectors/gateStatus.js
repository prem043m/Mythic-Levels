import { gatesForArcana, getGateById } from '@/data/catalog'
import { canUnlockGate } from '@/services/progression/unlocks'
import { getGateMastery } from '@/services/progression/engine'

export const GATE_STATUS_ORDER = ['locked', 'available', 'current', 'completed', 'mastered']

export const GATE_STATUS_META = {
  locked: {
    label: 'Locked',
    emptyMessage: 'All 27 Gates are unlocked.',
  },
  available: {
    label: 'Available',
    emptyMessage: 'No additional unlocked Gates waiting right now.',
  },
  current: {
    label: 'Current Gate',
    emptyMessage: 'No active Gate selected yet.',
  },
  completed: {
    label: 'Completed',
    emptyMessage: 'No Completed Gates yet — finish all required stages of a Gate.',
  },
  mastered: {
    label: 'Mastered',
    emptyMessage: 'No Mastered Gates yet — reach 100% mastery to claim your first.',
  },
}

/**
 * Single source of truth for Gate status across World Tree, Journey, and Realm views.
 * Returns one of: 'locked' | 'available' | 'current' | 'completed' | 'mastered'.
 */
export function getGateStatus(gateOrId, game) {
  const gate = typeof gateOrId === 'string' ? getGateById(gateOrId) : gateOrId
  if (!gate || !game) return 'locked'

  const record = game.progress?.gates?.[gate.id]
  if (record?.completedAt) {
    const { mastery } = getGateMastery(game, gate.id)
    if (Boolean(record.mastered) || Math.round((mastery || 0) * 100) >= 100) {
      return 'mastered'
    }
    return 'completed'
  }

  if (game.player?.currentArcana === gate.arcana && game.player?.currentGate === gate.gateNumber) {
    return 'current'
  }

  if (record?.unlocked && canUnlockGate(game, gate.id)) {
    return 'available'
  }

  return 'locked'
}

export function getGateUnlockRequirement(gate) {
  if (!gate) return 'Complete the previous Gate first to unlock.'
  const gates = gatesForArcana(gate.arcana)
  const idx = gates.findIndex((g) => g.id === gate.id)
  if (idx > 0) {
    const prev = gates[idx - 1]
    return `Complete Gate ${prev.gateNumber} (${prev.name}) first to unlock.`
  }
  return 'Complete the previous Arcana’s final Gate first to unlock.'
}
