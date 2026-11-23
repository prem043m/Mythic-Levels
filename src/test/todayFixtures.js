import { ALL_GATES, getGateById } from '@/data/catalog'
import { newPlayer, playStages } from '@/test/helpers'

export const TEST_DATE = '2026-03-01'

/**
 * Creates a brand new player state (first-time user).
 */
export function createFirstTimeUserFixture() {
  const game = newPlayer()
  return {
    game,
    dateKey: TEST_DATE,
    expected: {
      state: 'ready',
      kind: 'stage',
      characterLevel: 1,
      xpIntoLevel: 0,
      xpForLevel: 200,
      gateMastery: 0,
      streak: 0,
    },
  }
}

/**
 * Creates a state where a standard next stage is available.
 */
export function createStageFixture() {
  const game = newPlayer()
  return {
    game,
    dateKey: TEST_DATE,
    expected: {
      state: 'ready',
      kind: 'stage',
      primaryActionLabel: 'Begin quest',
      route: '/gate/beast-01',
    },
  }
}

/**
 * Creates a state where a scaffolded lighter variant of the stage is recommended.
 */
export function createScaffoldStageFixture() {
  const game = newPlayer()
  const gate = getGateById('beast-01')
  const played = playStages(game, gate, { from: 1, to: 1, perDay: 1, start: '2026-02-28' })
  played.progress.streak.lastActiveDate = '2026-02-28'
  played.progress.gates['beast-01'].drafts = {
    2: { attempts: 2, evaluation: { feedback: ['Needs more specific detail.'] } },
  }
  return {
    game: played,
    dateKey: '2026-03-01',
    expected: {
      state: 'ready',
      kind: 'stage',
      scaffold: true,
      primaryActionLabel: 'Begin lighter step',
      route: '/gate/beast-01',
    },
  }
}

/**
 * Creates a state where the player was away >= 3 days, triggering re-entry.
 */
export function createReEntryFixture() {
  const game = newPlayer()
  game.progress.streak.lastActiveDate = '2026-02-20'
  return {
    game,
    dateKey: TEST_DATE,
    expected: {
      state: 'ready',
      kind: 're-entry',
      primaryActionLabel: 'Start small',
      route: '/gate/beast-01',
    },
  }
}

/**
 * Creates a state where an earlier stage is sealed or needs revision.
 */
export function createReviseFixture() {
  const game = newPlayer()
  const gate = getGateById('beast-01')
  const played = playStages(game, gate, { from: 1, to: 7, perDay: 2, start: '2026-02-20' })
  played.progress.gates['beast-01'].days[1].evidence = {
    status: 'sealed',
    score: 0.5,
    quality: 50,
  }
  return {
    game: played,
    dateKey: '2026-03-01',
    expected: {
      state: 'ready',
      kind: 'revise',
      primaryActionLabel: 'Revisit',
      route: '/gate/beast-01',
    },
  }
}

/**
 * Creates a state where all stages are complete and the ritual is next.
 */
export function createRitualFixture() {
  const game = newPlayer()
  const gate = getGateById('beast-01')
  const played = playStages(game, gate, { from: 1, to: 7, perDay: 2, start: '2026-02-20' })
  return {
    game: played,
    dateKey: '2026-03-01',
    expected: {
      state: 'ready',
      kind: 'ritual',
      primaryActionLabel: 'Begin ritual',
      route: '/ritual/beast-01',
    },
  }
}

/**
 * Creates a state where the daily cap of 2 stages is reached for today.
 */
export function createTomorrowFixture() {
  const game = newPlayer()
  const gate = getGateById('beast-01')
  const played = playStages(game, gate, { from: 1, to: 2, perDay: 2, start: TEST_DATE })
  return {
    game: played,
    dateKey: TEST_DATE,
    expected: {
      state: 'done-today',
      kind: 'tomorrow',
      primaryActionLabel: 'Open Journal',
      route: '/journal',
    },
  }
}

/**
 * Creates a state where the current Gate is complete and the next Gate is ready.
 */
export function createNextGateFixture() {
  const game = newPlayer()
  game.progress.gates['beast-01'] = {
    completedAt: '2026-02-28T12:00:00Z',
    days: {},
  }
  return {
    game,
    dateKey: TEST_DATE,
    expected: {
      state: 'gate-complete',
      kind: 'next-gate',
      primaryActionLabel: 'Begin next Gate',
      route: '/journey',
    },
  }
}

/**
 * Creates a state where all 27 Gates have been completed.
 */
export function createAllGatesCompleteFixture() {
  const game = newPlayer()
  game.player.currentArcana = 'sage'
  game.player.currentGate = 9
  for (const gate of ALL_GATES) {
    game.progress.gates[gate.id] = {
      completedAt: '2026-02-20T00:00:00Z',
      days: {},
    }
  }
  return {
    game,
    dateKey: TEST_DATE,
    expected: {
      state: 'gate-complete',
      kind: 'next-gate',
      primaryActionLabel: 'Begin next Gate',
      route: '/journey',
    },
  }
}

/**
 * Creates a locked progression fixture (awaiting review).
 */
export function createLockedFixture() {
  const game = newPlayer()
  return {
    storeState: {
      status: 'locked',
      locked: true,
      game,
    },
    dateKey: TEST_DATE,
    expected: {
      state: 'locked',
      primaryActionLabel: 'Review',
      route: '/review',
    },
  }
}

/**
 * Creates an error fixture (store load failure).
 */
export function createErrorFixture() {
  return {
    storeState: {
      status: 'error',
      loadError: 'Corrupt storage record',
      game: null,
    },
    dateKey: TEST_DATE,
    expected: {
      state: 'error',
      primaryActionLabel: 'Try again',
      route: '/dashboard',
    },
  }
}

/**
 * Creates a loading fixture (store not yet hydrated).
 */
export function createLoadingFixture() {
  return {
    storeState: {
      status: 'loading',
      game: null,
    },
    dateKey: TEST_DATE,
    expected: {
      state: 'loading',
      hasPrimaryAction: false,
    },
  }
}
