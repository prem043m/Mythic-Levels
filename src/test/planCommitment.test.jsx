import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Plan from '@/pages/Plan'
import { createInitialState } from '@/services/progression/engine'
import { generateDailyPlan } from '@/services/quests/dailyPlan'
import { todayKey } from '@/utils/dates'
import { useGameStore } from '@/store/useGameStore'

const OPERATION_ID = '123e4567-e89b-42d3-a456-426614174000'
const ACCOUNT = { token: 'verified-token', username: 'alice', syncReady: true }
const PAYLOAD = {
  gateId: 'beast-01',
  questId: 'beast-01-day-1',
  durationHours: 24,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
}

let actions
let game

function installGame(planOverrides) {
  game = createInitialState({ name: 'Plan commitment test' })
  if (planOverrides) {
    const dateKey = todayKey()
    const plan = generateDailyPlan(game, dateKey)
    plan.morning = { ...plan.morning, ...planOverrides }
    game.progress.dailyPlans[dateKey] = plan
  }
  useGameStore.setState({ game })
  return game
}

function renderPlan() {
  render(<Plan />)
}

async function waitForQueue() {
  await waitFor(() => expect(actions.refreshCommitmentState).toHaveBeenCalled())
}

async function openConfirmation() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Make Commitment' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Make Commitment' }))
  expect(screen.getByRole('dialog', { name: 'Confirm commitment' })).toBeInTheDocument()
}

async function confirm() {
  fireEvent.click(screen.getByRole('button', { name: 'Confirm commitment' }))
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => OPERATION_ID) })
  game = createInitialState({ name: 'Plan commitment test' })

  actions = {
    savePlan: vi.fn(),
    refreshCommitmentState: vi.fn().mockResolvedValue({ status: 'loaded', queue: [] }),
    enqueueCommitmentOperation: vi.fn(async (operation) => ({
      status: 'queued',
      operation: { ...operation, state: 'pending', idempotencyKey: 'outbox-key' },
    })),
    drainCommitmentOutbox: vi.fn().mockResolvedValue({ status: 'paused', reason: 'transient-failure', settled: [] }),
    commit: vi.fn(),
  }
  useGameStore.setState({
    game,
    auth: ACCOUNT,
    sync: { status: 'ok', at: '2026-11-18T12:00:00.000Z', error: null },
    saveSyncPending: false,
    saveError: false,
    commitmentOverview: null,
    commitmentQueue: [],
    commitmentAccount: 'alice',
    commitmentSyncStatus: 'ready',
    ...actions,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('Daily Plan commitment acceptance', () => {
  it('does not enqueue or drain when a plan is generated, viewed, or edited', async () => {
    renderPlan()
    await waitForQueue()

    fireEvent.change(screen.getAllByLabelText('Task')[0], { target: { value: 'A personal edit to the suggestion' } })

    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
    expect(actions.drainCommitmentOutbox).not.toHaveBeenCalled()
  })

  it('requires explicit confirmation and sends canonical IDs, duration, and IANA time zone', async () => {
    installGame({ title: 'Manipulated label', task: 'Manipulated task' })
    renderPlan()
    await openConfirmation()

    expect(screen.getAllByText((_, element) => element?.textContent?.includes('Gate: The Gremlin of Flickering Thoughts')).length).toBeGreaterThan(0)
    expect(screen.getAllByText((_, element) => element?.textContent?.includes('Canonical quest: Day 1 — Recognition')).length).toBeGreaterThan(0)
    expect(screen.queryByText('Manipulated label')).not.toBeInTheDocument()
    expect(screen.getByText(/Estimated deadline:/)).toBeInTheDocument()
    expect(screen.getByText(/local estimate, not the authoritative deadline/)).toBeInTheDocument()
    expect(screen.getByText(/creates a commitment, not quest completion/)).toBeInTheDocument()
    expect(screen.getByText(/grants no rewards or progression/)).toBeInTheDocument()
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()

    await confirm()

    await waitFor(() => expect(actions.enqueueCommitmentOperation).toHaveBeenCalledOnce())
    expect(actions.enqueueCommitmentOperation).toHaveBeenCalledWith({
      operationIdentity: OPERATION_ID,
      type: 'accept',
      payload: PAYLOAD,
    })
    expect(actions.drainCommitmentOutbox).toHaveBeenCalledOnce()
    expect(actions.savePlan).not.toHaveBeenCalled()
    expect(actions.commit).not.toHaveBeenCalled()
    expect(useGameStore.getState().game).toBe(game)
  })

  it.each([24, 48, 72])('sends the selected %s-hour duration', async (durationHours) => {
    renderPlan()
    await openConfirmation()
    fireEvent.change(screen.getByLabelText('Deadline duration'), { target: { value: String(durationHours) } })
    await confirm()

    await waitFor(() => expect(actions.enqueueCommitmentOperation).toHaveBeenCalledOnce())
    expect(actions.enqueueCommitmentOperation.mock.calls[0][0].payload).toMatchObject({
      durationHours,
      timeZone: PAYLOAD.timeZone,
    })
    expect(actions.enqueueCommitmentOperation.mock.calls[0][0].payload).not.toHaveProperty('deadlineAt')
  })

  it('shows the server deadline after the outbox confirms acceptance', async () => {
    const commitment = {
      id: '123e4567-e89b-42d3-a456-426614174001',
      gateId: 'beast-01',
      questId: 'beast-01-day-1',
      status: 'ACTIVE',
      deadlineAt: '2026-11-20T12:00:00.000Z',
    }
    actions.drainCommitmentOutbox.mockResolvedValue({
      status: 'settled',
      settled: [{
        operationIdentity: OPERATION_ID,
        state: 'settled',
        serverResult: { status: 201, commitment },
      }],
    })
    renderPlan()
    await openConfirmation()
    await confirm()

    expect(await screen.findByText(/Commitment confirmed/)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`Server deadline: ${new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: PAYLOAD.timeZone,
    }).format(new Date(commitment.deadlineAt))}`))).toBeInTheDocument()
  })

  it.each([
    ['unknown quest', { id: 'not-a-canonical-quest' }],
    ['quest from a different Gate', { id: 'beast-02-day-1' }],
    ['boss trial', { id: 'beast-01-boss' }],
    ['ritual', { id: 'beast-01-ritual' }],
    ['recovery ritual', { id: 'beast-01-recovery' }],
    ['secondary suggestion', { kind: 'secondary' }],
    ['trial stage', { id: 'beast-01-day-7' }],
    ['non-actionable stage', { id: 'beast-01-day-2' }],
  ])('does not offer acceptance for a %s', async (_label, overrides) => {
    installGame(overrides)
    if (overrides.id === 'beast-01-day-7') {
      for (let day = 1; day < 7; day += 1) {
        game.progress.gates['beast-01'].days[day] = { completedAt: '2026-11-17T12:00:00.000Z' }
      }
      useGameStore.setState({ game })
    }
    renderPlan()
    await waitForQueue()

    expect(screen.queryByRole('button', { name: 'Make Commitment' })).not.toBeInTheDocument()
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
  })

  it('rejects acceptance for completed or locked stages and an unknown current Gate', async () => {
    installGame({ id: 'beast-01-day-1' })
    game.progress.gates['beast-01'].days[1] = { completedAt: '2026-11-17T12:00:00.000Z' }
    useGameStore.setState({ game })
    renderPlan()
    await waitForQueue()
    expect(screen.queryByRole('button', { name: 'Make Commitment' })).not.toBeInTheDocument()
    cleanup()

    game = createInitialState({ name: 'Plan commitment test' })
    game.progress.gates['beast-01'].unlocked = false
    game.progress.dailyPlans[todayKey()] = {
      ...generateDailyPlan(game, todayKey()),
      morning: { ...generateDailyPlan(game, todayKey()).morning },
    }
    useGameStore.setState({ game })
    renderPlan()
    await waitForQueue()
    expect(screen.queryByRole('button', { name: 'Make Commitment' })).not.toBeInTheDocument()
    cleanup()

    game = createInitialState({ name: 'Plan commitment test' })
    game.player.currentGate = 99
    useGameStore.setState({ game })
    renderPlan()
    expect(screen.getByRole('alert')).toHaveTextContent('No canonical current Gate')
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
  })

  it.each([
    ['verification-required', 'Authentication/verification required'],
    ['account-mismatch', 'Authentication/verification required'],
  ])('surfaces %s without claiming acceptance', async (reason, message) => {
    actions.enqueueCommitmentOperation.mockResolvedValue({ status: 'blocked', reason })
    renderPlan()
    await openConfirmation()
    await confirm()

    expect((await screen.findAllByText(new RegExp(message))).length).toBeGreaterThan(0)
    expect(actions.drainCommitmentOutbox).not.toHaveBeenCalled()
  })

  it('blocks acceptance while a local save is pending or conflicted', async () => {
    useGameStore.setState({ saveSyncPending: true })
    renderPlan()
    await waitForQueue()
    expect(screen.getByRole('button', { name: 'Make Commitment' })).toBeDisabled()
    expect(screen.getByText(/Save synchronization required/)).toBeInTheDocument()
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
    cleanup()

    useGameStore.setState({
      saveSyncPending: false,
      sync: { status: 'conflict', at: null, error: 'conflict' },
    })
    renderPlan()
    await waitForQueue()
    expect(screen.getByRole('button', { name: 'Make Commitment' })).toBeDisabled()
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
  })

  it('fails closed when the commitment state belongs to another account', async () => {
    useGameStore.setState({ commitmentAccount: 'bob' })
    renderPlan()
    await waitForQueue()

    expect(screen.getByRole('button', { name: 'Make Commitment' })).toBeDisabled()
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
  })

  it('distinguishes local queuing from server confirmation and retries without re-enqueueing', async () => {
    const operation = {
      operationIdentity: OPERATION_ID,
      type: 'accept',
      payload: PAYLOAD,
      state: 'pending',
      idempotencyKey: 'persisted-idempotency-key',
    }
    actions.enqueueCommitmentOperation.mockResolvedValue({ status: 'queued', operation })
    actions.drainCommitmentOutbox
      .mockResolvedValueOnce({ status: 'paused', reason: 'transient-failure', settled: [] })
      .mockResolvedValueOnce({
        status: 'settled',
        settled: [{ ...operation, state: 'settled', serverResult: { status: 201, commitment: { deadlineAt: '2026-11-20T12:00:00.000Z' } } }],
      })
    renderPlan()
    await openConfirmation()
    await confirm()

    expect(await screen.findByText(/Queued locally — awaiting server confirmation/)).toBeInTheDocument()
    expect(screen.queryByText(/^Commitment confirmed/)).not.toBeInTheDocument()
    useGameStore.setState({ commitmentQueue: [operation] })
    cleanup()
    actions.refreshCommitmentState.mockResolvedValue({ status: 'loaded', queue: [operation] })
    renderPlan()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry synchronization' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Retry synchronization' }))

    expect(await screen.findByText(/Commitment confirmed/)).toBeInTheDocument()
    expect(actions.enqueueCommitmentOperation).toHaveBeenCalledOnce()
    expect(actions.drainCommitmentOutbox).toHaveBeenCalledTimes(2)
    expect(useGameStore.getState().commitmentQueue[0].idempotencyKey).toBe('persisted-idempotency-key')
  })

  it('does not create duplicate operations from repeated confirmation clicks', async () => {
    let finishEnqueue
    actions.enqueueCommitmentOperation.mockReturnValue(new Promise((resolve) => { finishEnqueue = resolve }))
    renderPlan()
    await openConfirmation()
    const confirmButton = screen.getByRole('button', { name: 'Confirm commitment' })
    fireEvent.click(confirmButton)
    fireEvent.click(confirmButton)

    expect(actions.enqueueCommitmentOperation).toHaveBeenCalledOnce()
    finishEnqueue({ status: 'queued', operation: { operationIdentity: OPERATION_ID, state: 'pending' } })
    await waitFor(() => expect(actions.drainCommitmentOutbox).toHaveBeenCalledOnce())
  })

  it('reports local-storage failure and offline preflight separately', async () => {
    actions.enqueueCommitmentOperation.mockResolvedValueOnce({ status: 'storage-error', error: 'storage-unavailable' })
    renderPlan()
    await openConfirmation()
    await confirm()
    expect(await screen.findByText('Could not save operation locally. No network delivery was attempted.')).toBeInTheDocument()
    expect(actions.drainCommitmentOutbox).not.toHaveBeenCalled()
    cleanup()

    actions.enqueueCommitmentOperation.mockResolvedValueOnce({ status: 'offline', error: 'offline' })
    renderPlan()
    await openConfirmation()
    await confirm()
    expect((await screen.findAllByText(/Could not verify the account while offline/)).length).toBeGreaterThan(0)
    expect(actions.drainCommitmentOutbox).not.toHaveBeenCalled()
  })
})
