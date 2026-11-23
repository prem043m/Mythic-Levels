import { useEffect, useRef, useState } from 'react'
import { getQuest } from '@/data/catalog'
import { Btn, H, Panel } from '@/components/ui'
import { useGameStore } from '@/store/useGameStore'

const RECOVERY_DURATIONS = [24, 48, 72]
const EXTENSION_DURATIONS = Array.from({ length: 24 }, (_, index) => index + 1)

const STATUS_LABELS = {
  ACTIVE: 'Active',
  COMPLETED_ON_TIME: 'Completed on time',
  COMPLETED_LATE: 'Completed late',
  MISSED: 'Missed',
  ABANDONED: 'Abandoned',
  EXCUSED: 'Excused',
}

function canonicalNames(commitment) {
  const found = commitment && getQuest(commitment.gateId, commitment.questId)
  if (!found) return { gate: 'Unknown canonical Gate', quest: 'Unknown canonical quest' }
  return {
    gate: found.gate.name,
    quest: found.kind === 'boss'
      ? (found.quest.title || found.quest.name || 'Unknown canonical quest')
      : (found.quest.title || 'Unknown canonical quest'),
  }
}

function isCanonicalDay(commitment) {
  return getQuest(commitment?.gateId, commitment?.questId)?.kind === 'day'
}

function formatServerTime(value, timeZone) {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp) || typeof timeZone !== 'string' || !timeZone) return 'Unavailable'
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(timestamp)
  } catch {
    return 'Unavailable'
  }
}

function formatRemaining(deadlineAt, now) {
  const deadline = Date.parse(deadlineAt)
  if (!Number.isFinite(deadline)) return 'Unavailable'
  const difference = deadline - now
  if (difference <= 0) return 'Deadline passed; waiting for server status.'

  const minutes = Math.floor(difference / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const remainingMinutes = minutes % 60
  const parts = []
  if (days) parts.push(`${days}d`)
  if (hours) parts.push(`${hours}h`)
  if (remainingMinutes || parts.length === 0) parts.push(`${remainingMinutes}m`)
  return parts.join(' ')
}

function operationStatus(operation, isSending) {
  if (operation.state === 'settled') return 'Confirmed by server'
  if (operation.state === 'reconciliation-required') return 'Needs reconciliation'
  if (operation.state === 'attention-required') return 'Requires user attention'
  if (operation.state === 'rate-limited') return 'Rate limited'
  if (operation.state === 'auth-required') {
    return operation.lastError?.status === 403
      || ['email-not-verified', 'verification-required'].includes(operation.lastError?.error)
      ? 'Email verification required'
      : 'Authentication required'
  }
  if (['offline', 'client-request-failed', 'identity-check-failed', 'server-failure'].includes(operation.lastError?.error)
    || (Number.isInteger(operation.lastError?.status) && operation.lastError.status >= 500)) {
    return 'Offline or temporarily unavailable'
  }
  if (isSending) return 'Sending'
  return 'Queued locally — awaiting server confirmation'
}

function operationKind(result, operationIdentity) {
  const settled = result?.settled?.some((operation) => (
    operation.operationIdentity === operationIdentity && operation.state === 'settled'
  ))
  const operation = result?.operation?.operationIdentity === operationIdentity ? result.operation : null
  if (settled || operation?.state === 'settled') return 'confirmed'
  if (operation?.state === 'rate-limited') return 'rate-limited'
  if (operation?.state === 'reconciliation-required') return 'reconciliation'
  if (operation?.state === 'attention-required') return 'attention'
  if (operation?.state === 'auth-required') {
    return ['email-not-verified', 'verification-required'].includes(operation.lastError?.error)
      ? 'verification'
      : 'authentication'
  }

  if (result?.status === 'blocked') {
    if (result.reason === 'verification-required') return 'verification'
    if (['authentication-required', 'account-mismatch'].includes(result.reason)) return 'authentication'
    if (result.reason === 'save-not-synchronized') return 'save-sync'
  }
  if (result?.status === 'storage-error') return 'storage'
  if (result?.status === 'reconciliation-required') return 'reconciliation'
  if (['attention-required', 'identity-conflict', 'not-reconcilable'].includes(result?.status)) return 'attention'
  if (result?.status === 'paused') {
    if (['rate-limited', 'retry-after-active', 'retry-after-unavailable'].includes(result.reason)) return 'rate-limited'
    if (['authentication-required', 'account-mismatch'].includes(result.reason)) return 'authentication'
    if (result.reason === 'verification-required') return 'verification'
    return 'offline'
  }
  if (result?.status === 'offline') return 'offline'
  if (result?.status === 'queued') return 'queued'
  return 'error'
}

const FEEDBACK = {
  confirmed: 'Confirmed by server.',
  queued: 'Queued locally — awaiting server confirmation.',
  authentication: 'Authentication required. Sign in again before retrying.',
  verification: 'Email verification required before this operation can be sent.',
  'save-sync': 'Save synchronization required before this operation can be sent.',
  'rate-limited': 'Rate limited. The operation remains queued locally.',
  reconciliation: 'Needs reconciliation. Review the unresolved operation before continuing.',
  attention: 'This operation requires user attention. It remains in the local queue.',
  storage: 'Commitment storage is unavailable. No operation was discarded.',
  offline: 'Offline or temporarily unavailable. Any queued operation remains saved locally.',
  error: 'The operation could not be confirmed. Refresh the server state before retrying.',
}

function operationName(type) {
  return ({
    accept: 'Commitment acceptance',
    extend: 'Deadline extension',
    complete: 'Completion report',
    abandon: 'Commitment abandonment',
    recover: 'Recovery commitment',
  })[type] || 'Commitment operation'
}

function recoveryTimeZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof zone === 'string' && zone
      ? new Intl.DateTimeFormat(undefined, { timeZone: zone }).resolvedOptions().timeZone
      : null
  } catch {
    return null
  }
}

function validTimeZone(value) {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value }).format()
    return true
  } catch {
    return false
  }
}

function ConfirmationDialog({ dialog, submitting, onCancel, onConfirm, dialogRef }) {
  if (!dialog) return null
  const isRecovery = dialog.type === 'recover'
  const isExtension = dialog.type === 'extend'
  const names = canonicalNames(dialog.commitment)
  const title = isExtension
    ? 'Extend commitment'
    : isRecovery
      ? 'Recover missed commitment'
      : 'Abandon commitment'

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-void/80 p-4 backdrop-blur-sm">
      <Panel
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="commitment-dialog-title"
        aria-describedby="commitment-dialog-description"
        className="w-full max-w-lg border border-ancient-dim/50"
      >
        <H><span id="commitment-dialog-title">{title}</span></H>
        <div className="space-y-4 text-sm">
          <p id="commitment-dialog-description">
            {isExtension
              ? 'Any extension is subject to server validation. The server remains authoritative for the deadline and eligibility.'
              : isRecovery
                ? 'This creates a new commitment linked to the missed record. The original missed history will remain unchanged.'
                : 'This commitment will be marked abandoned. Its original history remains, and abandonment affects commitment streak rules. This does not remove a completed quest or reverse earned game rewards.'}
          </p>
          <p><strong>Gate:</strong> {names.gate}</p>
          <p><strong>Quest:</strong> {names.quest}</p>
          {isExtension && (
            <label className="block">
              Extension duration
              <select
                autoFocus
                aria-label="Extension duration"
                className="mt-1 w-full rounded-lg border border-ancient-dim/40 bg-obsidian-2 px-3 py-2 text-ink"
                value={dialog.durationHours}
                onChange={(event) => dialog.setDurationHours(Number(event.target.value))}
              >
                {EXTENSION_DURATIONS.map((hours) => <option key={hours} value={hours}>{hours} hour{hours === 1 ? '' : 's'}</option>)}
              </select>
            </label>
          )}
          {isRecovery && (
            <>
              <label className="block">
                Recovery duration
                <select
                  autoFocus
                  aria-label="Recovery duration"
                  className="mt-1 w-full rounded-lg border border-ancient-dim/40 bg-obsidian-2 px-3 py-2 text-ink"
                  value={dialog.durationHours}
                  onChange={(event) => dialog.setDurationHours(Number(event.target.value))}
                >
                  {RECOVERY_DURATIONS.map((hours) => <option key={hours} value={hours}>{hours} hours</option>)}
                </select>
              </label>
              <label className="block">
                IANA time zone
                <input
                  aria-label="Recovery time zone"
                  className="mt-1 w-full rounded-lg border border-ancient-dim/40 bg-obsidian-2 px-3 py-2 text-ink"
                  value={dialog.timeZone || ''}
                  onChange={(event) => dialog.setTimeZone(event.target.value)}
                />
              </label>
              {!validTimeZone(dialog.timeZone) && <p role="alert" className="text-ember">Enter a valid IANA time zone.</p>}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Btn type="button" disabled={submitting || (isRecovery && !validTimeZone(dialog.timeZone))} onClick={onConfirm}>
              {submitting ? 'Submitting…' : isExtension ? 'Confirm extension' : isRecovery ? 'Confirm recovery' : 'Confirm abandonment'}
            </Btn>
            <Btn type="button" variant="ghost" disabled={submitting} onClick={onCancel}>Cancel</Btn>
          </div>
        </div>
      </Panel>
    </div>
  )
}

export default function CommitmentPanel() {
  const {
    auth,
    commitmentOverview,
    commitmentQueue = [],
    commitmentSyncStatus,
    commitmentError,
    commitmentAccount,
    refreshCommitmentState,
    enqueueCommitmentOperation,
    drainCommitmentOutbox,
  } = useGameStore()
  const account = typeof auth?.username === 'string' ? auth.username.trim().toLowerCase() : null
  const accountMatches = Boolean(account && commitmentAccount === account)
  const overview = accountMatches ? commitmentOverview : null
  const queue = accountMatches ? commitmentQueue : []
  const active = overview?.active?.status === 'ACTIVE' ? overview.active : null
  const history = Array.isArray(overview?.history) ? overview.history : []
  const [dialog, setDialog] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const submitLock = useRef(false)
  const identities = useRef(new Map())
  const previousFocus = useRef(null)
  const dialogRef = useRef(null)
  const dialogOpen = Boolean(dialog)

  useEffect(() => {
    let mounted = true
    refreshCommitmentState().catch(() => {
      if (mounted) setFeedback({ account, kind: 'offline' })
    })
    return () => { mounted = false }
  }, [account, refreshCommitmentState])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!dialogOpen) return undefined
    const focusable = () => [...(dialogRef.current?.querySelectorAll('button:not(:disabled), select:not(:disabled)') || [])]
    focusable()[0]?.focus()

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !submitLock.current) {
        setDialog(null)
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      previousFocus.current?.focus?.()
    }
  }, [dialogOpen])

  const refresh = async () => {
    setFeedback(null)
    try {
      const result = await refreshCommitmentState()
      if (result?.status !== 'loaded' && result?.status !== 'blocked') {
        setFeedback({ account, kind: result?.status === 'storage-error' ? 'storage' : result?.status === 'offline' ? 'offline' : null })
      }
    } catch {
      setFeedback({ account, kind: 'offline' })
    }
  }

  const getOperationIdentity = (spec) => {
    const signature = `${account}:${JSON.stringify(spec)}`
    if (identities.current.has(signature)) return { signature, operationIdentity: identities.current.get(signature) }
    const operationIdentity = globalThis.crypto?.randomUUID?.()
    if (typeof operationIdentity !== 'string') return null
    identities.current.set(signature, operationIdentity)
    return { signature, operationIdentity }
  }

  const hasConfirmedOperation = (result, operationIdentity) => (
    result?.settled?.some((operation) => (
      operation.operationIdentity === operationIdentity && operation.state === 'settled'
    ))
    || (result?.operation?.operationIdentity === operationIdentity && result.operation.state === 'settled')
  )

  const executeOperation = async (spec) => {
    if (submitLock.current || !accountMatches) return
    submitLock.current = true
    setSubmitting(true)
    setFeedback(null)

    const identity = getOperationIdentity(spec)
    if (!identity) {
      setFeedback({ account, kind: 'error' })
      setDialog(null)
      submitLock.current = false
      setSubmitting(false)
      return
    }

    const operation = { operationIdentity: identity.operationIdentity, ...spec }
    try {
      const queued = await enqueueCommitmentOperation(operation)
      if (hasConfirmedOperation(queued, identity.operationIdentity)) {
        identities.current.delete(identity.signature)
        setFeedback({ account, kind: 'confirmed' })
        setDialog(null)
        await refreshCommitmentState()
        return
      }

      const queuedKind = operationKind(queued, identity.operationIdentity)
      if (queuedKind !== 'queued') {
        setFeedback({ account, kind: queuedKind })
        setDialog(null)
        return
      }

      setFeedback({ account, kind: 'queued' })
      setDialog(null)
      const delivered = await drainCommitmentOutbox()
      if (hasConfirmedOperation(delivered, identity.operationIdentity)) {
        identities.current.delete(identity.signature)
        setFeedback({ account, kind: 'confirmed' })
      } else {
        setFeedback({ account, kind: operationKind(delivered, identity.operationIdentity) })
      }
    } catch {
      setFeedback({ account, kind: 'offline' })
      setDialog(null)
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const unresolvedOperation = (predicate) => queue.find((operation) => (
    operation.state !== 'settled' && predicate(operation)
  ))
  const canRetry = queue.some((operation) => ['pending', 'rate-limited', 'auth-required'].includes(operation.state))
  const activeExtensionPending = Boolean(active && unresolvedOperation((operation) => (
    operation.type === 'extend' && operation.commitmentId === active.id
  )))
  const activeAbandonPending = Boolean(active && unresolvedOperation((operation) => (
    operation.type === 'abandon' && operation.commitmentId === active.id
  )))
  const recoveredIds = new Set(history.filter((item) => item.recoveryForId).map((item) => item.recoveryForId))
  const recoveryCandidates = !active
    ? history.filter((item) => (
      item.status === 'MISSED'
      && item.id
      && !recoveredIds.has(item.id)
      && isCanonicalDay(item)
      && !unresolvedOperation((operation) => operation.type === 'recover' && operation.missedCommitmentId === item.id)
    ))
    : []

  const feedbackForAccount = feedback?.account === account ? feedback : null
  const globalFeedbackKind = commitmentError?.kind === 'storage-error'
    ? 'storage'
    : commitmentError?.kind === 'verification-required'
      ? 'verification'
      : commitmentError?.kind === 'authentication-required' || commitmentError?.kind === 'account-mismatch'
        ? 'authentication'
        : commitmentError?.kind === 'save-sync'
          ? 'save-sync'
          : commitmentSyncStatus === 'offline' || commitmentError?.kind === 'offline'
            ? 'offline'
            : commitmentSyncStatus === 'error'
              ? 'error'
              : null
  const message = feedbackForAccount?.kind
    ? FEEDBACK[feedbackForAccount.kind]
    : globalFeedbackKind
      ? FEEDBACK[globalFeedbackKind]
      : null

  const openDialog = (event, nextDialog) => {
    previousFocus.current = event.currentTarget
    setFeedback(null)
    setDialog(nextDialog)
  }

  const startExtension = (event) => {
    if (!active || active.status !== 'ACTIVE' || active.extensionUsed || activeExtensionPending) return
    openDialog(event, {
      type: 'extend',
      commitment: active,
      durationHours: 1,
      setDurationHours: (durationHours) => setDialog((current) => ({ ...current, durationHours })),
    })
  }

  const startAbandonment = (event) => {
    if (!active || active.status !== 'ACTIVE' || activeAbandonPending) return
    openDialog(event, { type: 'abandon', commitment: active })
  }

  const startRecovery = (event, missed) => {
    const timeZone = recoveryTimeZone()
    openDialog(event, {
      type: 'recover',
      commitment: missed,
      durationHours: 24,
      timeZone,
      setDurationHours: (durationHours) => setDialog((current) => ({ ...current, durationHours })),
      setTimeZone: (nextTimeZone) => setDialog((current) => ({ ...current, timeZone: nextTimeZone })),
    })
  }

  const confirmDialog = () => {
    if (!dialog) return
    if (dialog.type === 'extend') {
      executeOperation({
        type: 'extend',
        commitmentId: dialog.commitment.id,
        payload: { extensionHours: dialog.durationHours },
      })
    } else if (dialog.type === 'abandon') {
      executeOperation({
        type: 'abandon',
        commitmentId: dialog.commitment.id,
      })
    } else if (dialog.type === 'recover' && dialog.timeZone) {
      executeOperation({
        type: 'recover',
        missedCommitmentId: dialog.commitment.id,
        payload: {
          gateId: dialog.commitment.gateId,
          questId: dialog.commitment.questId,
          durationHours: dialog.durationHours,
          timeZone: dialog.timeZone,
        },
      })
    }
  }

  const isLoading = commitmentSyncStatus === 'loading' || (!overview && commitmentSyncStatus === 'idle')
  const retryOperations = async () => {
    setFeedback(null)
    try {
      const result = await drainCommitmentOutbox()
      const settled = Array.isArray(result?.settled) && result.settled.length > 0
      if (settled) setFeedback({ account, kind: 'confirmed' })
      else setFeedback({ account, kind: operationKind(result, null) })
    } catch {
      setFeedback({ account, kind: 'offline' })
    }
  }

  return (
    <Panel aria-labelledby="commitment-panel-heading" className="space-y-5 border border-ancient-dim/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <H className="mb-1"><span id="commitment-panel-heading">Commitments</span></H>
          <p className="text-sm text-muted">Server-confirmed commitments and locally queued operations.</p>
        </div>
        <Btn
          type="button"
          variant="ghost"
          disabled={!account || commitmentSyncStatus === 'loading' || commitmentSyncStatus === 'draining'}
          onClick={refresh}
        >
          Refresh commitments
        </Btn>
      </div>

      {message && <p role="status" aria-live="polite" aria-atomic="true" className="rounded-lg border border-ancient-dim/40 px-3 py-2 text-sm text-ancient">{message}</p>}

      {!account && <p role="status" className="text-sm text-muted">Sign in with a verified account to view and manage commitments.</p>}
      {account && !accountMatches && <p role="status" className="text-sm text-muted">Loading commitments for this account…</p>}
      {accountMatches && isLoading && <p role="status" aria-live="polite" className="text-sm text-muted">Loading commitment state…</p>}

      {accountMatches && !isLoading && (
        <>
          <section aria-labelledby="active-commitment-heading" className="rounded-xl border border-ancient-dim/40 bg-obsidian/50 p-4">
            <h3 id="active-commitment-heading" className="mb-3 font-display text-ancient">Active commitment</h3>
            {active ? (() => {
              const names = canonicalNames(active)
              const recoverySource = history.find((item) => item.id === active.recoveryForId)
              const recoveryNames = recoverySource ? canonicalNames(recoverySource) : null
              const statusLabel = STATUS_LABELS[active.status] || 'Status unavailable'
              return (
                <div className="space-y-3">
                  <div>
                    <p className="font-semibold text-ink">{names.quest}</p>
                    <p className="text-sm text-muted">{names.gate}</p>
                  </div>
                  <dl className="grid gap-3 text-sm sm:grid-cols-2">
                    <div><dt className="text-muted">Status</dt><dd role="status">{statusLabel}</dd></div>
                    <div><dt className="text-muted">Time zone</dt><dd>{active.timeZone || 'Unavailable'}</dd></div>
                    <div><dt className="text-muted">Server deadline</dt><dd>{formatServerTime(active.deadlineAt, active.timeZone)}</dd></div>
                    <div><dt className="text-muted">Remaining</dt><dd>{formatRemaining(active.deadlineAt, now)}</dd></div>
                    <div><dt className="text-muted">Accepted</dt><dd>{formatServerTime(active.acceptedAt, active.timeZone)}</dd></div>
                    <div><dt className="text-muted">Extension used</dt><dd>{active.extensionUsed ? 'Yes' : 'No'}</dd></div>
                  </dl>
                  {active.recoveryForId && (
                    <p className="text-sm text-muted">
                      Recovery commitment linked to {recoveryNames ? `${recoveryNames.quest} — ${recoveryNames.gate}` : 'an earlier missed commitment'}.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {!active.extensionUsed && (
                      <Btn type="button" variant="ghost" disabled={activeExtensionPending || submitting} onClick={startExtension}>
                        {activeExtensionPending ? 'Extension queued' : 'Extend commitment'}
                      </Btn>
                    )}
                    <Btn type="button" variant="ghost" disabled={activeAbandonPending || submitting} onClick={startAbandonment}>
                      {activeAbandonPending ? 'Abandonment queued' : 'Abandon commitment'}
                    </Btn>
                  </div>
                </div>
              )
            })() : (
              <p className="text-sm text-muted">There is no server-confirmed active commitment.</p>
            )}
          </section>

          <section aria-labelledby="pending-operations-heading" className="space-y-3">
            <h3 id="pending-operations-heading" className="font-display text-ancient">Local operations</h3>
            {queue.length ? (
              <ul className="space-y-2">
                {queue.map((operation) => {
                  const status = operationStatus(operation, commitmentSyncStatus === 'draining')
                  const names = canonicalNames({
                    gateId: operation.payload?.gateId,
                    questId: operation.payload?.questId,
                  })
                  return (
                    <li key={operation.operationId} className="rounded-lg border border-ancient-dim/30 px-3 py-2 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <strong>{operationName(operation.type)}</strong>
                        <span role="status" aria-live="polite">{status}</span>
                      </div>
                      {['accept', 'recover'].includes(operation.type) && (
                        <p className="text-muted">{names.quest} — {names.gate}</p>
                      )}
                      {operation.retryAfterAt && (
                        <p className="text-xs text-muted">Retry not before: {formatServerTime(operation.retryAfterAt, operation.payload?.timeZone || 'UTC')}</p>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">No local commitment operations.</p>
            )}
            {canRetry && account && (
              <Btn type="button" variant="ghost" disabled={commitmentSyncStatus === 'draining'} onClick={retryOperations}>
                {commitmentSyncStatus === 'draining' ? 'Sending…' : 'Retry queued operations'}
              </Btn>
            )}
          </section>

          <section aria-labelledby="commitment-history-heading" className="space-y-3">
            <h3 id="commitment-history-heading" className="font-display text-ancient">History</h3>
            {history.length ? (
              <ol className="space-y-3">
                {history.map((item) => {
                  const names = canonicalNames(item)
                  const linked = item.recoveryForId ? history.find((entry) => entry.id === item.recoveryForId) : null
                  const linkedNames = linked ? canonicalNames(linked) : null
                  return (
                    <li key={item.id} className="rounded-lg border border-ancient-dim/30 px-3 py-3">
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{names.quest}</strong>
                        <span>{STATUS_LABELS[item.status] || 'Status unavailable'}</span>
                      </div>
                      <p className="text-sm text-muted">{names.gate}</p>
                      <dl className="mt-2 grid gap-2 text-xs text-muted sm:grid-cols-2">
                        <div><dt>Accepted</dt><dd>{formatServerTime(item.acceptedAt, item.timeZone)}</dd></div>
                        <div><dt>Deadline</dt><dd>{formatServerTime(item.deadlineAt, item.timeZone)}</dd></div>
                        {item.completedAt && <div><dt>Completed</dt><dd>{formatServerTime(item.completedAt, item.timeZone)}</dd></div>}
                      </dl>
                      {item.recoveryForId && (
                        <p className="mt-2 text-xs text-muted">
                          Recovery for {linkedNames ? `${linkedNames.quest} — ${linkedNames.gate}` : 'an earlier missed commitment'}.
                        </p>
                      )}
                      {item.status === 'MISSED' && (
                        recoveryCandidates.some((candidate) => candidate.id === item.id)
                        && (
                          <Btn
                            type="button"
                            variant="ghost"
                            className="mt-3"
                            disabled={submitting}
                            aria-label={`Recover missed commitment: ${names.quest} — ${names.gate}`}
                            onClick={(event) => startRecovery(event, item)}
                          >
                            Recover missed commitment
                          </Btn>
                        )
                      )}
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="text-sm text-muted">No commitment history yet.</p>
            )}
            {overview?.nextCursor && (
              <p role="note" className="text-xs text-muted">
                More server history is available, but this store currently exposes no next-page action. Refreshing shows only the available first page.
              </p>
            )}
          </section>
        </>
      )}

      <ConfirmationDialog
        dialog={dialog}
        submitting={submitting}
        dialogRef={dialogRef}
        onCancel={() => setDialog(null)}
        onConfirm={confirmDialog}
      />
    </Panel>
  )
}
