import { getGateById, getGateByPosition } from '@/data/catalog'
import { getGateMastery } from '@/services/progression/engine'
import { recommendNextPractice } from '@/services/progression/recommend'
import { levelFromXp } from '@/services/progression/xp'
import { ROUTES } from '@/config/routes'

/**
 * @typedef {'ready' | 'done-today' | 'gate-complete' | 'loading' | 'error' | 'locked'} TodayState
 *
 * @typedef {'stage' | 're-entry' | 'revise' | 'ritual' | 'tomorrow' | 'next-gate'} TodayKind
 *
 * @typedef {Object} PrimaryAction
 * @property {string} label
 * @property {string} route
 *
 * @typedef {Object} GateSummary
 * @property {string} id
 * @property {string} name
 * @property {string} arcanaId
 *
 * @typedef {Object} ProgressSummary
 * @property {number} characterLevel
 * @property {number} xpIntoLevel
 * @property {number} xpForLevel
 * @property {number | null} gateMastery - 0..1, null if no active Gate
 * @property {number} streak
 *
 * @typedef {Object} TodayViewModel
 * @property {TodayState} state
 * @property {TodayKind} [kind] - as returned by recommend.js
 * @property {string} [title] - recommender `title`
 * @property {string} [reason] - recommender `reason`
 * @property {string} [focus] - recommender `focus`
 * @property {number} [stageDay] - recommender `stageDay`
 * @property {number} [estimatedMinutes] - recommender `minutes`, omitted if absent
 * @property {boolean} [scaffold] - recommender `scaffold`: true marks the lighter variant of a stage
 * @property {PrimaryAction} [primaryAction]
 * @property {GateSummary} [gate]
 * @property {ProgressSummary} progress
 * @property {{ result: unknown }} [completed] - engine result `r`, passed unchanged to Ceremony
 */

const KIND_TO_STATE = {
  stage: 'ready',
  're-entry': 'ready',
  revise: 'ready',
  ritual: 'ready',
  tomorrow: 'done-today',
  'next-gate': 'gate-complete',
}

function resolvePrimaryAction(state, kind, gate, scaffold = false) {
  if (state === 'loading') return undefined
  if (state === 'error') return { label: 'Try again', route: ROUTES.world }
  if (state === 'locked') return { label: 'Review', route: '/review' }
  if (state === 'done-today') return { label: 'Open Journal', route: ROUTES.journal }
  if (state === 'gate-complete') return { label: 'Begin next Gate', route: ROUTES.journey }
  if (state === 'ready') {
    if (kind === 'ritual') {
      return {
        label: 'Begin ritual',
        route: gate ? ROUTES.ritual(gate.id) : ROUTES.journey,
      }
    }
    if (kind === 'revise') {
      return {
        label: 'Revisit',
        route: gate ? ROUTES.gate(gate.id) : ROUTES.journey,
      }
    }
    if (kind === 're-entry') {
      return {
        label: 'Start small',
        route: gate ? ROUTES.gate(gate.id) : ROUTES.journey,
      }
    }
    if (kind === 'stage') {
      return {
        label: scaffold ? 'Begin lighter step' : 'Begin quest',
        route: gate ? ROUTES.gate(gate.id) : ROUTES.journey,
      }
    }
    return {
      label: 'Begin quest',
      route: gate ? ROUTES.gate(gate.id) : ROUTES.journey,
    }
  }
  return undefined
}

function resolveProgress(game, gate) {
  if (!game || !game.player) {
    return {
      characterLevel: 1,
      xpIntoLevel: 0,
      xpForLevel: 200,
      gateMastery: null,
      streak: 0,
    }
  }

  const xp = typeof game.player.xp === 'number' ? game.player.xp : 0
  const level = levelFromXp(xp)
  const streak = typeof game.progress?.streak?.current === 'number'
    ? game.progress.streak.current
    : (typeof game.progress?.streak === 'number' ? game.progress.streak : 0)

  const masteryResult = gate ? getGateMastery(game, gate.id) : null
  const gateMastery = typeof masteryResult?.mastery === 'number' ? masteryResult.mastery : null

  return {
    characterLevel: level.level,
    xpIntoLevel: level.intoLevel,
    xpForLevel: level.toNext,
    gateMastery,
    streak,
  }
}

/**
 * Pure selector that computes the TodayViewModel from store state, recommender output, and dateKey.
 * Never reads the clock.
 *
 * @param {Object} state - The game store state or game progression state
 * @param {string} [dateKey] - Calendar day key ('YYYY-MM-DD')
 * @param {Object} [options] - Optional overrides (recommendation, completed)
 * @returns {TodayViewModel}
 */
export function selectToday(state, dateKey, options = {}) {
  const isDirectRecommendation = Boolean(options?.kind)
  const recommendationOverride = isDirectRecommendation ? options : options?.recommendation
  const completedOverride = options?.completed || state?.completed

  const game = state?.game || (state?.player && state?.progress ? state : null)

  const isLoading = !state || state.status === 'loading' || state.loading === true
  const isError = Boolean(state?.status === 'error' || state?.error || state?.loadError)
  const isLocked = Boolean(
    state?.status === 'locked'
    || state?.locked
    || state?.progressionLocked
    || game?.locked
    || game?.progressionLocked,
  )

  let effectiveState = 'ready'
  if (isLoading) effectiveState = 'loading'
  else if (isError) effectiveState = 'error'
  else if (isLocked) effectiveState = 'locked'

  let recommendation = recommendationOverride || null
  if (!recommendation && !isLoading && !isError && !isLocked && game) {
    if (typeof dateKey !== 'string' || dateKey.trim().length === 0) {
      throw new TypeError('selectToday requires a dateKey string argument')
    }
    recommendation = recommendNextPractice(game, dateKey)
  }

  let gate = null
  if (recommendation?.gateId) {
    gate = getGateById(recommendation.gateId)
  }
  if (!gate && game?.player?.currentArcana && game?.player?.currentGate) {
    gate = getGateByPosition(game.player.currentArcana, game.player.currentGate)
  }

  const progress = resolveProgress(game, gate)

  if (effectiveState === 'loading') {
    return {
      state: 'loading',
      progress,
    }
  }

  if (effectiveState === 'error') {
    const errorText = (typeof state?.error === 'string' && state.error)
      || (typeof state?.loadError === 'string' && state.loadError)
      || 'Save could not be loaded'
    return {
      state: 'error',
      title: errorText,
      reason: 'There was a problem loading your save data.',
      primaryAction: { label: 'Try again', route: ROUTES.world },
      progress,
    }
  }

  if (effectiveState === 'locked') {
    return {
      state: 'locked',
      title: 'Progression locked',
      reason: 'Your progression is temporarily locked pending review.',
      primaryAction: { label: 'Review', route: '/review' },
      progress,
    }
  }

  if (recommendation?.kind && KIND_TO_STATE[recommendation.kind]) {
    effectiveState = KIND_TO_STATE[recommendation.kind]
  }

  const scaffold = Boolean(recommendation?.scaffold)
  const primaryAction = resolvePrimaryAction(effectiveState, recommendation?.kind, gate, scaffold)

  const viewModel = {
    state: effectiveState,
    progress,
  }

  if (recommendation?.kind) viewModel.kind = recommendation.kind
  if (recommendation?.title) viewModel.title = recommendation.title
  if (recommendation?.reason) {
    viewModel.reason = recommendation.kind === 're-entry'
      ? recommendation.reason.replace(/nothing you earned is lost/i, 'all your progress is safe')
      : recommendation.reason
  }
  if (recommendation?.focus) viewModel.focus = recommendation.focus
  if (typeof recommendation?.stageDay === 'number') viewModel.stageDay = recommendation.stageDay
  if (typeof recommendation?.minutes === 'number' && recommendation.minutes > 0) {
    viewModel.estimatedMinutes = recommendation.minutes
  }
  if (scaffold) viewModel.scaffold = true
  if (primaryAction) viewModel.primaryAction = primaryAction
  if (gate) {
    viewModel.gate = {
      id: gate.id,
      name: gate.name,
      arcanaId: gate.arcana,
    }
  }
  if (completedOverride) viewModel.completed = completedOverride

  return viewModel
}
