import { describe, it, expect } from 'vitest'
import { selectToday } from '@/selectors/today'
import {
  createFirstTimeUserFixture,
  createStageFixture,
  createScaffoldStageFixture,
  createReEntryFixture,
  createReviseFixture,
  createRitualFixture,
  createTomorrowFixture,
  createNextGateFixture,
  createAllGatesCompleteFixture,
  createLockedFixture,
  createErrorFixture,
  createLoadingFixture,
  TEST_DATE,
} from '@/test/todayFixtures'

describe('selectToday selector', () => {
  it('maps stage kind to ready state with Begin quest action', () => {
    const { game, dateKey, expected } = createStageFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.title).toMatch(/Day 1:/)
    expect(vm.reason).toBeTruthy()
    expect(vm.estimatedMinutes).toBeGreaterThan(0)
    expect(vm.gate).toEqual({
      id: 'beast-01',
      name: 'The Gremlin of Flickering Thoughts',
      arcanaId: 'beast',
    })
  })

  it('maps scaffolded stage kind to ready state with Begin lighter step action and scaffold flag', () => {
    const { game, dateKey, expected } = createScaffoldStageFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.scaffold).toBe(true)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.title).toMatch(/A lighter start:/)
    expect(vm.estimatedMinutes).toBeGreaterThan(0)
  })

  it('maps re-entry kind to ready state with Start small action', () => {
    const { game, dateKey, expected } = createReEntryFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.title).toMatch(/Return gently:/)
    expect(vm.reason).toMatch(/last practice/)
  })

  it('maps revise kind to ready state with Revisit action', () => {
    const { game, dateKey, expected } = createReviseFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.title).toMatch(/Strengthen your Day/)
  })

  it('maps ritual kind to ready state with Begin ritual action', () => {
    const { game, dateKey, expected } = createRitualFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.title).toMatch(/Enter the final ritual:/)
  })

  it('maps tomorrow kind to done-today state with Open Journal action', () => {
    const { game, dateKey, expected } = createTomorrowFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.estimatedMinutes).toBeUndefined()
  })

  it('maps next-gate kind to gate-complete state with Begin next Gate action', () => {
    const { game, dateKey, expected } = createNextGateFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
  })

  it('handles first-time user without defaulting to made-up values', () => {
    const { game, dateKey, expected } = createFirstTimeUserFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.progress).toEqual({
      characterLevel: expected.characterLevel,
      xpIntoLevel: expected.xpIntoLevel,
      xpForLevel: expected.xpForLevel,
      gateMastery: expected.gateMastery,
      streak: expected.streak,
    })
    expect(vm.stageDay).toBe(1)
  })

  it('handles all 27 Gates completed cleanly', () => {
    const { game, dateKey, expected } = createAllGatesCompleteFixture()
    const vm = selectToday(game, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.kind).toBe(expected.kind)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.gate).toEqual({
      id: 'sage-09',
      name: 'The Crown of Transcendence',
      arcanaId: 'sage',
    })
  })

  it('handles locked progression state', () => {
    const { storeState, dateKey, expected } = createLockedFixture()
    const vm = selectToday(storeState, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.title).toBe('Progression locked')
    expect(vm.reason).toBeTruthy()
    expect(vm.progress).toBeDefined()
  })

  it('handles error state with retry action', () => {
    const { storeState, dateKey, expected } = createErrorFixture()
    const vm = selectToday(storeState, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.primaryAction).toEqual({
      label: expected.primaryActionLabel,
      route: expected.route,
    })
    expect(vm.title).toBe('Corrupt storage record')
    expect(vm.reason).toBeTruthy()
    expect(vm.progress).toBeDefined()
  })

  it('handles loading state with no primary action', () => {
    const { storeState, dateKey, expected } = createLoadingFixture()
    const vm = selectToday(storeState, dateKey)

    expect(vm.state).toBe(expected.state)
    expect(vm.primaryAction).toBeUndefined()
    expect(vm.progress).toEqual({
      characterLevel: 1,
      xpIntoLevel: 0,
      xpForLevel: 200,
      gateMastery: null,
      streak: 0,
    })
  })

  it('is a pure function: returns identical output for same input and does not mutate state', () => {
    const { game, dateKey } = createStageFixture()
    const snapshotBefore = JSON.stringify(game)

    const vm1 = selectToday(game, dateKey)
    const snapshotAfterVm1 = JSON.stringify(game)
    const vm2 = selectToday(game, dateKey)
    const snapshotAfterVm2 = JSON.stringify(game)

    expect(vm1).toEqual(vm2)
    expect(snapshotBefore).toBe(snapshotAfterVm1)
    expect(snapshotAfterVm1).toBe(snapshotAfterVm2)
  })

  it('requires a dateKey argument when computing progression from state', () => {
    const { game } = createStageFixture()
    expect(() => selectToday(game)).toThrow(TypeError)
    expect(() => selectToday(game, '')).toThrow(TypeError)
  })

  it('passes engine completion result unchanged to completed field', () => {
    const { game, dateKey } = createStageFixture()
    const fakeResult = { ok: true, xpEarned: 20, stage: 1 }
    const vm = selectToday(game, dateKey, { completed: { result: fakeResult } })

    expect(vm.completed).toEqual({ result: fakeResult })
  })

  it('supports direct recommendation override', () => {
    const { game } = createStageFixture()
    const customRec = {
      kind: 'ritual',
      title: 'Custom Ritual Title',
      reason: 'Custom Reason',
      minutes: 30,
      gateId: 'beast-01',
    }
    const vm = selectToday(game, TEST_DATE, customRec)

    expect(vm.state).toBe('ready')
    expect(vm.kind).toBe('ritual')
    expect(vm.title).toBe('Custom Ritual Title')
    expect(vm.primaryAction).toEqual({
      label: 'Begin ritual',
      route: '/ritual/beast-01',
    })
  })
})
