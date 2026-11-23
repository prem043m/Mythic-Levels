import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import CommitmentPanel from '@/components/CommitmentPanel'
import { getQuest } from '@/data/catalog'
import { useGameStore } from '@/store/useGameStore'

const OPERATION_ID = '123e4567-e89b-42d3-a456-426614174000'
const COMMITMENT_ID = '123e4567-e89b-42d3-a456-426614174001'
const MISSED_ID = '123e4567-e89b-42d3-a456-426614174002'
const ZONE = 'America/New_York'
const firstQuest = getQuest('beast-01', 'beast-01-day-1')

vi.mock('@/store/useGameStore', () => ({ useGameStore: vi.fn() }))

let state
let actions

function commitment(overrides = {}) {
  return {
    id: COMMITMENT_ID,
    gateId: 'beast-01',
    questId: 'beast-01-day-1',
    acceptedAt: '2026-11-18T12:00:00.000Z',
    deadlineAt: '2026-11-20T12:00:00.000Z',
    timeZone: ZONE,
    status: 'ACTIVE',
    completedAt: null,
    recoveryForId: null,
    extensionUsed: false,
    ...overrides,
  }
}

function missedCommitment(overrides = {}) {
  return commitment({
    id: MISSED_ID,
    status: 'MISSED',
    deadlineAt: '2026-11-15T12:00:00.000Z',
    extensionUsed: false,
    ...overrides,
  })
}

function configureStore(overrides = {}) {
  actions = {
    refreshCommitmentState: vi.fn().mockResolvedValue({
      status: 'loaded',
      overview: { active: null, history: [], nextCursor: null },
      queue: [],
    }),
    enqueueCommitmentOperation: vi.fn(async (operation) => ({
      status: 'queued',
      operation: { ...operation, state: 'pending', idempotencyKey: 'persisted-key' },
    })),
    drainCommitmentOutbox: vi.fn().mockResolvedValue({
      status: 'paused',
      reason: 'transient-failure',
      settled: [],
    }),
    commit: vi.fn(),
    complete: vi.fn(),
    award: vi.fn(),
  }
  state = {
    auth: { username: 'alice' },
    commitmentOverview: { active: null, history: [], nextCursor: null },
    commitmentQueue: [],
    commitmentSyncStatus: 'ready',
    commitmentError: null,
    commitmentAccount: 'alice',
    ...actions,
    ...overrides,
  }
  useGameStore.mockImplementation((selector) => (typeof selector === 'function' ? selector(state) : state))
  return state
}

function renderPanel() {
  return render(<CommitmentPanel />)
}

async function openActiveDialog(buttonName) {
  fireEvent.click(screen.getByRole('button', { name: buttonName }))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
}

beforeEach(() => {
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => OPERATION_ID) })
  configureStore()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('CommitmentPanel', () => {
  it('renders the no-active and empty-history states', async () => {
    renderPanel()

    expect(await screen.findByText('There is no server-confirmed active commitment.')).toBeInTheDocument()
    expect(screen.getByText('No commitment history yet.')).toBeInTheDocument()
  })

  it('renders canonical names and server-authoritative active details', () => {
    const active = commitment({
      gateName: 'Untrusted Gate',
      questName: 'Untrusted Quest',
      recoveryForId: MISSED_ID,
      extensionUsed: true,
    })
    state.commitmentOverview = {
      active,
      history: [missedCommitment()],
      nextCursor: null,
    }

    renderPanel()

    expect(screen.getAllByText(firstQuest.gate.name)).toHaveLength(2)
    expect(screen.getAllByText(firstQuest.quest.title)).toHaveLength(2)
    expect(screen.queryByText('Untrusted Gate')).not.toBeInTheDocument()
    expect(screen.queryByText('Untrusted Quest')).not.toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText(ZONE)).toBeInTheDocument()
    expect(screen.getByText('Yes')).toBeInTheDocument()
    expect(screen.getByText(/Recovery commitment linked to/)).toBeInTheDocument()
    expect(screen.getByText(new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: ZONE,
    }).format(new Date(active.deadlineAt)))).toBeInTheDocument()
  })

  it('does not present a pending local operation as an active commitment', () => {
    state.commitmentOverview = { active: null, history: [], nextCursor: null }
    state.commitmentQueue = [{
      operationId: '123e4567-e89b-42d3-a456-426614174003',
      operationIdentity: OPERATION_ID,
      type: 'accept',
      payload: { gateId: 'beast-01', questId: 'beast-01-day-1' },
      state: 'pending',
      idempotencyKey: 'saved-key',
    }]

    renderPanel()

    expect(screen.getByText('There is no server-confirmed active commitment.')).toBeInTheDocument()
    expect(screen.getByText('Queued locally — awaiting server confirmation')).toBeInTheDocument()
  })

  it('shows sending, authentication, and email verification queue states distinctly', () => {
    state.commitmentSyncStatus = 'draining'
    state.commitmentQueue = [{
      operationId: '123e4567-e89b-42d3-a456-426614174003',
      type: 'extend',
      commitmentId: COMMITMENT_ID,
      payload: { extensionHours: 2 },
      state: 'pending',
    }]
    const { rerender } = renderPanel()
    expect(screen.getByText('Sending')).toBeInTheDocument()

    state.commitmentSyncStatus = 'ready'
    state.commitmentQueue = [{
      operationId: '123e4567-e89b-42d3-a456-426614174003',
      type: 'accept',
      payload: {},
      state: 'auth-required',
      lastError: { error: 'email-not-verified' },
    }]
    rerender(<CommitmentPanel />)
    expect(screen.getByText('Email verification required')).toBeInTheDocument()

    state.commitmentQueue[0].lastError = { error: 'authentication-required' }
    rerender(<CommitmentPanel />)
    expect(screen.getByText('Authentication required')).toBeInTheDocument()

    state.commitmentQueue[0] = {
      ...state.commitmentQueue[0],
      state: 'pending',
      lastError: { error: 'client-request-failed' },
    }
    rerender(<CommitmentPanel />)
    expect(screen.getByText('Offline or temporarily unavailable')).toBeInTheDocument()
  })

  it('shows rate-limit and reconciliation states without dropping operations', () => {
    state.commitmentQueue = [
      {
        operationId: '123e4567-e89b-42d3-a456-426614174003',
        type: 'extend',
        commitmentId: COMMITMENT_ID,
        payload: { extensionHours: 2 },
        state: 'rate-limited',
        retryAfterAt: '2026-11-19T12:00:00.000Z',
      },
      {
        operationId: '123e4567-e89b-42d3-a456-426614174004',
        type: 'abandon',
        commitmentId: COMMITMENT_ID,
        payload: {},
        state: 'reconciliation-required',
      },
    ]

    renderPanel()

    expect(screen.getByText('Rate limited')).toBeInTheDocument()
    expect(screen.getByText('Needs reconciliation')).toBeInTheDocument()
    expect(state.commitmentQueue).toHaveLength(2)
  })

  it('shows user-attention, storage, and offline states', () => {
    state.commitmentQueue = [{
      operationId: '123e4567-e89b-42d3-a456-426614174003',
      type: 'abandon',
      commitmentId: COMMITMENT_ID,
      payload: {},
      state: 'attention-required',
    }]
    const { rerender } = renderPanel()
    expect(screen.getByText('Requires user attention')).toBeInTheDocument()

    state.commitmentQueue = []
    state.commitmentSyncStatus = 'error'
    state.commitmentError = { kind: 'storage-error', code: 'storage-unavailable' }
    rerender(<CommitmentPanel />)
    expect(screen.getByText(/Commitment storage is unavailable/)).toBeInTheDocument()

    state.commitmentSyncStatus = 'offline'
    state.commitmentError = { kind: 'offline', code: 'offline' }
    rerender(<CommitmentPanel />)
    expect(screen.getByText(/Offline or temporarily unavailable/)).toBeInTheDocument()
  })

  it('labels settled outbox operations as confirmed by the server', () => {
    state.commitmentQueue = [{
      operationId: '123e4567-e89b-42d3-a456-426614174003',
      operationIdentity: OPERATION_ID,
      type: 'abandon',
      commitmentId: COMMITMENT_ID,
      payload: {},
      state: 'settled',
      serverResult: { status: 200, commitment: commitment({ status: 'ABANDONED' }) },
    }]

    renderPanel()

    expect(screen.getByText('Confirmed by server')).toBeInTheDocument()
  })

  it('shows a verification error from the store', () => {
    state.commitmentSyncStatus = 'blocked'
    state.commitmentError = { kind: 'verification-required', code: 'email-not-verified' }

    renderPanel()

    expect(screen.getByText(/Email verification required before this operation/)).toBeInTheDocument()
  })

  it('hides extension controls after the server reports the extension was used', () => {
    state.commitmentOverview.active = commitment({ extensionUsed: true })

    renderPanel()

    expect(screen.queryByRole('button', { name: 'Extend commitment' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abandon commitment' })).toBeInTheDocument()
  })

  it('offers only whole-hour extension choices from one through 24', async () => {
    state.commitmentOverview.active = commitment()
    renderPanel()
    await openActiveDialog('Extend commitment')

    const options = screen.getByLabelText('Extension duration').querySelectorAll('option')
    expect(options).toHaveLength(24)
    expect([...options].map((option) => Number(option.value))).toEqual(Array.from({ length: 24 }, (_, index) => index + 1))
  })

  it('uses the existing outbox action for extension and blocks duplicate clicks', async () => {
    state.commitmentOverview.active = commitment()
    let finishEnqueue
    actions.enqueueCommitmentOperation.mockReturnValue(new Promise((resolve) => { finishEnqueue = resolve }))
    renderPanel()
    await openActiveDialog('Extend commitment')
    fireEvent.change(screen.getByLabelText('Extension duration'), { target: { value: '4' } })
    const confirmButton = screen.getByRole('button', { name: 'Confirm extension' })
    fireEvent.click(confirmButton)
    fireEvent.click(confirmButton)

    expect(actions.enqueueCommitmentOperation).toHaveBeenCalledOnce()
    expect(actions.enqueueCommitmentOperation).toHaveBeenCalledWith({
      operationIdentity: OPERATION_ID,
      type: 'extend',
      commitmentId: COMMITMENT_ID,
      payload: { extensionHours: 4 },
    })
    finishEnqueue({ status: 'queued' })
    await waitFor(() => expect(actions.drainCommitmentOutbox).toHaveBeenCalledOnce())
  })

  it('does not enqueue abandonment before confirmation and closes safely with Escape', async () => {
    state.commitmentOverview.active = commitment()
    renderPanel()
    const trigger = screen.getByRole('button', { name: 'Abandon commitment' })
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Confirm abandonment' }))

    expect(screen.getByText(/marked abandoned/)).toBeInTheDocument()
    expect(screen.getByText(/original history remains/)).toBeInTheDocument()
    expect(screen.getByText(/affects commitment streak rules/)).toBeInTheDocument()
    expect(screen.getByText(/does not remove a completed quest or reverse earned game rewards/)).toBeInTheDocument()
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
  })

  it('submits abandonment only after confirmation through the store actions', async () => {
    state.commitmentOverview.active = commitment()
    renderPanel()
    await openActiveDialog('Abandon commitment')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm abandonment' }))

    await waitFor(() => expect(actions.enqueueCommitmentOperation).toHaveBeenCalledOnce())
    expect(actions.enqueueCommitmentOperation).toHaveBeenCalledWith({
      operationIdentity: OPERATION_ID,
      type: 'abandon',
      commitmentId: COMMITMENT_ID,
    })
    expect(actions.drainCommitmentOutbox).toHaveBeenCalledOnce()
  })

  it('offers recovery only for canonical missed history without a recovery child or active commitment', () => {
    state.commitmentOverview = {
      active: null,
      history: [
        missedCommitment(),
        missedCommitment({ id: '123e4567-e89b-42d3-a456-426614174005' }),
        commitment({
          id: '123e4567-e89b-42d3-a456-426614174006',
          recoveryForId: '123e4567-e89b-42d3-a456-426614174005',
          status: 'COMPLETED_ON_TIME',
        }),
        missedCommitment({
          id: '123e4567-e89b-42d3-a456-426614174007',
          questId: 'unknown-quest',
        }),
        missedCommitment({
          id: '123e4567-e89b-42d3-a456-426614174008',
          questId: 'beast-01-boss',
        }),
      ],
      nextCursor: null,
    }

    renderPanel()

    expect(screen.getAllByRole('button', { name: /Recover missed commitment:/ })).toHaveLength(1)
  })

  it('preserves the missed source and creates a linked recovery operation after confirmation', async () => {
    const original = missedCommitment()
    state.commitmentOverview = { active: null, history: [original], nextCursor: null }
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /Recover missed commitment:/ }))
    expect(screen.getByRole('dialog', { name: 'Recover missed commitment' })).toBeInTheDocument()
    expect(actions.enqueueCommitmentOperation).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Recovery duration'), { target: { value: '72' } })
    fireEvent.change(screen.getByLabelText('Recovery time zone'), { target: { value: 'Europe/London' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm recovery' }))

    await waitFor(() => expect(actions.enqueueCommitmentOperation).toHaveBeenCalledOnce())
    expect(actions.enqueueCommitmentOperation).toHaveBeenCalledWith({
      operationIdentity: OPERATION_ID,
      type: 'recover',
      missedCommitmentId: MISSED_ID,
      payload: {
        gateId: original.gateId,
        questId: original.questId,
        durationHours: 72,
        timeZone: 'Europe/London',
      },
    })
    expect(state.commitmentOverview.history[0]).toEqual(original)
    expect(actions.commit).not.toHaveBeenCalled()
    expect(actions.complete).not.toHaveBeenCalled()
  })

  it('renders all server history status labels without recalculating them', () => {
    const statuses = ['COMPLETED_ON_TIME', 'COMPLETED_LATE', 'MISSED', 'ABANDONED', 'EXCUSED']
    state.commitmentOverview.history = statuses.map((status, index) => commitment({
      id: `123e4567-e89b-42d3-a456-42661417401${index}`,
      status,
      completedAt: status.startsWith('COMPLETED') ? '2026-11-19T12:00:00.000Z' : null,
    }))

    renderPanel()

    for (const label of ['Completed on time', 'Completed late', 'Missed', 'Abandoned', 'Excused']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('shows the empty history state and warns when the store cannot load another page', () => {
    state.commitmentOverview = { active: null, history: [], nextCursor: 'next-page-cursor' }

    renderPanel()

    expect(screen.getByText('No commitment history yet.')).toBeInTheDocument()
    expect(screen.getByText(/More server history is available, but this store currently exposes no next-page action/)).toBeInTheDocument()
  })

  it('announces loading and refresh errors accessibly', async () => {
    state.commitmentSyncStatus = 'loading'
    const { rerender } = renderPanel()
    expect(screen.getByText('Loading commitment state…')).toHaveAttribute('aria-live', 'polite')

    state.commitmentSyncStatus = 'offline'
    state.commitmentError = { kind: 'offline', code: 'offline' }
    rerender(<CommitmentPanel />)
    expect(screen.getByRole('status')).toHaveTextContent(/Offline or temporarily unavailable/)
  })

  it('refreshes through the store action and exposes retry only for retryable queued work', async () => {
    state.commitmentQueue = [{
      operationId: '123e4567-e89b-42d3-a456-426614174003',
      type: 'extend',
      commitmentId: COMMITMENT_ID,
      payload: { extensionHours: 1 },
      state: 'pending',
    }]
    const { rerender } = renderPanel()
    await waitFor(() => expect(actions.refreshCommitmentState).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: 'Retry queued operations' }))
    await waitFor(() => expect(actions.drainCommitmentOutbox).toHaveBeenCalledOnce())

    state.commitmentQueue = [{
      operationId: '123e4567-e89b-42d3-a456-426614174003',
      type: 'extend',
      commitmentId: COMMITMENT_ID,
      payload: { extensionHours: 1 },
      state: 'reconciliation-required',
    }]
    rerender(<CommitmentPanel />)
    expect(screen.queryByRole('button', { name: 'Retry queued operations' })).not.toBeInTheDocument()
  })

  it('does not call fetch or local storage and does not mutate progression or rewards', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const getItem = vi.spyOn(Storage.prototype, 'getItem')
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem')
    state.commitmentOverview.active = commitment()

    renderPanel()

    expect(fetch).not.toHaveBeenCalled()
    expect(getItem).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(removeItem).not.toHaveBeenCalled()
    expect(actions.commit).not.toHaveBeenCalled()
    expect(actions.complete).not.toHaveBeenCalled()
    expect(actions.award).not.toHaveBeenCalled()
  })
})
