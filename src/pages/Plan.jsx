import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useGameStore } from '@/store/useGameStore'
import { generateDailyPlan } from '@/services/quests/dailyPlan'
import {
  QUEST_COPY,
  QUEST_STATUS_META,
  clearQuestTimers,
  formatCountdown,
  getSlotTypeMeta,
  isCanonicalQuestCompleted,
  isGateVerifiedQuest,
  loadQuestTimers,
  msUntilEndOfDay,
  resolveQuestRewards,
  resolveQuestStatus,
  saveQuestTimers,
} from '@/services/quests/questStatus'
import { playTimerBell } from '@/services/audio/chimes'
import { isAvailableOn } from '@/services/settings/settings'
import { todayKey, addDays } from '@/utils/dates'
import { Panel, H, Btn } from '@/components/ui'
import { getGateByPosition, getQuest } from '@/data/catalog'
import { GateEmblem } from '@/components/ProgressionIdentity'

const SLOTS = [['morning', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening']]
const COMMITMENT_DURATIONS = [24, 48, 72]
const field = 'w-full rounded-lg bg-obsidian-2 border border-ancient-dim/40 px-3 py-2 text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50'

const ATTRIBUTE_LABELS = {
  focus: 'Focus',
  discipline: 'Discipline',
  awareness: 'Awareness',
  knowledge: 'Knowledge',
  communication: 'Communication',
  emotionalBalance: 'Emotional Balance',
  perspective: 'Perspective',
  connection: 'Connection',
  wisdom: 'Wisdom',
}

function resolveActionableMainStage(game, suggestion) {
  if (!game || suggestion?.kind !== 'main' || typeof suggestion.id !== 'string') return null
  const gate = getGateByPosition(game.player.currentArcana, game.player.currentGate)
  if (!gate) return null

  const found = getQuest(gate.id, suggestion.id)
  if (!found || found.kind !== 'day' || found.gate.id !== gate.id) return null
  if (found.quest.phase === 'trial' || ['ritual', 'recovery', 'secondary'].includes(found.quest.type)) return null

  const record = game.progress.gates[gate.id]
  if (!record?.unlocked || record.gateId !== gate.id) return null
  if (record.days[found.quest.day]?.completedAt) return null

  const nextStage = gate.days.find((day) => !record.days[day.day]?.completedAt)
  if (nextStage?.id !== found.quest.id) return null
  if (found.quest.day > 1 && !record.days[found.quest.day - 1]?.completedAt) return null

  return { gate, quest: found.quest }
}

function currentTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (typeof zone !== 'string' || !zone) return null
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone })
    return zone
  } catch {
    return null
  }
}

function formatDeadline(value, timeZone) {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime()) || !timeZone) return null
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(date)
  } catch {
    return null
  }
}

function commitmentStatus(result, operationIdentity) {
  const settled = result?.settled?.find((item) => item.operationIdentity === operationIdentity && item.state === 'settled')
  const settledOperation = settled
    || (result?.operation?.operationIdentity === operationIdentity && result.operation.state === 'settled' ? result.operation : null)
  if (settledOperation) {
    return { kind: 'confirmed', commitment: settledOperation.serverResult?.commitment || null }
  }
  if (result?.status === 'blocked') {
    if (result.reason === 'save-not-synchronized') return { kind: 'save-sync' }
    if (['authentication-required', 'verification-required', 'account-mismatch'].includes(result.reason)) return { kind: 'authentication' }
  }
  if (result?.status === 'storage-error') return { kind: 'storage-error' }
  if (result?.status === 'reconciliation-required') return { kind: 'reconciliation' }
  if (result?.status === 'attention-required' || result?.status === 'identity-conflict') return { kind: 'attention' }
  if (result?.status === 'paused') {
    if (result.reason === 'rate-limited' || result.reason?.startsWith('retry-after')) return { kind: 'rate-limited' }
    if (['authentication-required', 'verification-required', 'account-mismatch'].includes(result.reason)) return { kind: 'authentication' }
    if (result.reason === 'save-not-synchronized') return { kind: 'save-sync' }
    return { kind: 'queued' }
  }
  if (result?.status === 'offline') return { kind: 'not-queued-offline' }
  if (result?.status === 'queued') return { kind: 'queued' }
  return { kind: 'error' }
}

function CommitmentAcceptance({ game, suggestion, compact = false }) {
  const store = useGameStore()
  const {
    auth,
    sync,
    saveSyncPending,
    saveError,
    serverProgression,
    serverHasSave,
    commitmentOverview,
    commitmentQueue,
    commitmentAccount,
    refreshCommitmentState,
    enqueueCommitmentOperation,
    drainCommitmentOutbox,
  } = store
  const candidate = resolveActionableMainStage(game, suggestion)
  const account = typeof auth?.username === 'string' ? auth.username.trim().toLowerCase() : null
  const accountScopeMatches = Boolean(account && commitmentAccount === account)
  const saveIsSafe = serverProgression
    ? Boolean(accountScopeMatches && auth?.token && serverHasSave)
    : Boolean(
      accountScopeMatches
      && auth?.syncReady === true
      && sync?.status === 'ok'
      && saveSyncPending === false
      && !saveError,
    )
  const [queueLoadResult, setQueueLoadResult] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [durationHours, setDurationHours] = useState(24)
  const [previewTime, setPreviewTime] = useState(null)
  const [timeZone] = useState(currentTimeZone)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState(null)
  const submitLock = useRef(false)
  const operationRef = useRef(null)
  const queueLoaded = !account || (queueLoadResult?.account === account && queueLoadResult.status === 'loaded')
  const queueLoadError = account && queueLoadResult?.account === account && queueLoadResult.status === 'error'

  useEffect(() => {
    let active = true
    if (!account) return () => { active = false }
    refreshCommitmentState()
      .then((result) => {
        if (!active) return
        setQueueLoadResult({
          account,
          status: Array.isArray(result?.queue) ? 'loaded' : 'error',
        })
      })
      .catch(() => {
        if (active) setQueueLoadResult({ account, status: 'error' })
      })
    return () => { active = false }
  }, [account, refreshCommitmentState])

  const activeCommitment = accountScopeMatches && candidate ? commitmentOverview?.active : null
  const canonicalActive = activeCommitment && candidate
    && activeCommitment.gateId === candidate.gate.id
    && activeCommitment.questId === candidate.quest.id
    ? activeCommitment
    : null
  const queuedOperation = accountScopeMatches && candidate
    ? commitmentQueue.find((operation) => operation.type === 'accept'
      && operation.payload?.gateId === candidate.gate.id
      && operation.payload?.questId === candidate.quest.id
      && operation.state !== 'settled')
    : null
  const canInteract = Boolean(
    candidate
    && account
    && accountScopeMatches
    && queueLoaded
    && !queueLoadError
    && saveIsSafe
    && !canonicalActive
    && !queuedOperation,
  )

  const setNoticeFromResult = (result, operationIdentity) => {
    const outcome = commitmentStatus(result, operationIdentity)
    let nextNotice = outcome
    if (outcome.kind === 'confirmed') {
      const deadlineAt = outcome.commitment?.deadlineAt
      nextNotice = { ...outcome, formattedDeadline: deadlineAt ? formatDeadline(deadlineAt, timeZone) : null }
      operationRef.current = null
    }
    setNotice(candidate ? { ...nextNotice, gateId: candidate.gate.id, questId: candidate.quest.id } : nextNotice)
    return outcome
  }

  const retryPendingOperation = async () => {
    if (submitLock.current || !queuedOperation || !saveIsSafe) return
    submitLock.current = true
    setSubmitting(true)
    try {
      const result = await drainCommitmentOutbox()
      setNoticeFromResult(result, queuedOperation.operationIdentity)
    } catch {
      setNotice({ kind: 'queued', gateId: candidate?.gate.id, questId: candidate?.quest.id })
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const confirmAcceptance = async () => {
    if (submitLock.current || !canInteract || !candidate || !timeZone) return
    submitLock.current = true
    setSubmitting(true)
    const payload = {
      gateId: candidate.gate.id,
      questId: candidate.quest.id,
      durationHours,
      timeZone,
    }
    const signature = JSON.stringify(payload)
    let operation = operationRef.current?.signature === signature ? operationRef.current.operation : null
    if (!operation) {
      const operationIdentity = globalThis.crypto?.randomUUID?.()
      if (!operationIdentity) {
        setNotice({ kind: 'error', gateId: candidate.gate.id, questId: candidate.quest.id })
        submitLock.current = false
        setSubmitting(false)
        return
      }
      operation = { operationIdentity, type: 'accept', payload }
      operationRef.current = { signature, operation }
    }

    try {
      const queued = await enqueueCommitmentOperation(operation)
      const outcome = setNoticeFromResult(queued, operation.operationIdentity)
      if (outcome.kind === 'confirmed') setConfirming(false)
      if (outcome.kind !== 'queued') return

      setConfirming(false)
      setNotice({ kind: 'queued', gateId: candidate.gate.id, questId: candidate.quest.id })
      const delivered = await drainCommitmentOutbox()
      setNoticeFromResult(delivered, operation.operationIdentity)
    } catch {
      setNotice({ kind: 'error', gateId: candidate.gate.id, questId: candidate.quest.id })
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const visibleNotice = notice && notice.gateId === candidate?.gate.id && notice.questId === candidate?.quest.id
    ? notice
    : null
  const confirmationNotice = visibleNotice?.kind === 'confirmed'
  const estimatedDeadline = previewTime
    ? formatDeadline(new Date(previewTime.getTime() + durationHours * 60 * 60 * 1000), timeZone)
    : null

  return (
    <div className={compact ? 'space-y-3' : 'mt-4 space-y-3'}>
      {candidate && (
        <div className="rounded-xl border border-amber-300/20 bg-white/[0.02] p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">Commit to today’s actionable stage</p>
              {!account && <p className="text-xs text-muted mt-0.5">Sign in with a verified account to make a commitment.</p>}
              {account && !accountScopeMatches && <p className="text-xs text-muted mt-0.5">Checking the commitment queue for this account…</p>}
              {account && accountScopeMatches && !saveIsSafe && (
                <p className="text-xs text-ember mt-0.5" role="status">
                  Save synchronization required. Finish uploading the latest save or resolve the save conflict before accepting.
                </p>
              )}
            </div>
            {!canonicalActive && !queuedOperation && (
              <Btn type="button" disabled={!canInteract || submitting} onClick={() => {
                setDurationHours(24)
                setPreviewTime(new Date())
                setNotice(null)
                setConfirming(true)
              }}>
                Make Commitment
              </Btn>
            )}
          </div>
          {queueLoadError && <p className="text-sm text-ember" role="alert">Could not verify the local commitment queue. No new operation was created.</p>}
          {queueLoaded && canonicalActive && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/25 bg-amber-300/[0.06] px-3 py-2 text-sm">
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-200">
                <span aria-hidden="true">🔒</span>
                <strong>Commitment confirmed</strong>
              </span>
              {canonicalActive.deadlineAt && (
                <p className="font-mono tabular-nums text-xs text-muted">
                  Server deadline: {formatDeadline(canonicalActive.deadlineAt, timeZone) || canonicalActive.deadlineAt}
                </p>
              )}
            </div>
          )}
          {queueLoaded && queuedOperation && !confirmationNotice && (
            <div role="status" className="space-y-2 text-sm">
              {queuedOperation.state === 'reconciliation-required'
                ? <p><strong>Needs reconciliation.</strong> Do not submit a second commitment.</p>
                : queuedOperation.state === 'attention-required'
                  ? <p><strong>Needs attention.</strong> Do not submit a second commitment.</p>
                  : queuedOperation.state === 'rate-limited'
                    ? <p><strong>Rate limited.</strong> This operation remains queued locally and is not confirmed.</p>
                    : queuedOperation.state === 'auth-required'
                      ? <p><strong>Authentication/verification required.</strong> The operation remains queued locally.</p>
                      : <p><strong>Queued locally — awaiting server confirmation.</strong></p>}
              {!['reconciliation-required', 'attention-required'].includes(queuedOperation.state) && (
                <Btn type="button" variant="ghost" disabled={submitting || !saveIsSafe} onClick={retryPendingOperation}>
                  {submitting ? 'Checking…' : 'Retry synchronization'}
                </Btn>
              )}
            </div>
          )}
          {visibleNotice && !canonicalActive && (!queuedOperation || confirmationNotice) && (
            <p className="text-sm" role={visibleNotice.kind === 'error' || visibleNotice.kind === 'storage-error' ? 'alert' : 'status'}>
              {visibleNotice.kind === 'confirmed' && <><strong>Commitment confirmed.</strong>{visibleNotice.formattedDeadline && <span> Server deadline: {visibleNotice.formattedDeadline}</span>}</>}
              {visibleNotice.kind === 'queued' && <><strong>Queued locally — awaiting server confirmation.</strong> No commitment is confirmed yet.</>}
              {visibleNotice.kind === 'authentication' && 'Authentication/verification required. No commitment was confirmed.'}
              {visibleNotice.kind === 'save-sync' && 'Save synchronization required. No commitment was accepted.'}
              {visibleNotice.kind === 'rate-limited' && 'Rate limited. The operation remains queued locally and is not confirmed.'}
              {visibleNotice.kind === 'reconciliation' && 'Needs reconciliation. Do not submit another acceptance.'}
              {visibleNotice.kind === 'attention' && 'This operation needs attention. No second acceptance was created.'}
              {visibleNotice.kind === 'storage-error' && 'Could not save operation locally. No network delivery was attempted.'}
              {visibleNotice.kind === 'not-queued-offline' && 'Could not verify the account while offline. No operation was queued.'}
              {visibleNotice.kind === 'error' && 'Could not create or confirm the commitment. Check the queue before trying again.'}
            </p>
          )}
        </div>
      )}

      {confirming && candidate && (
        <Panel role="dialog" aria-modal="true" aria-labelledby="commitment-confirmation-title">
          <H>
            <span id="commitment-confirmation-title">Confirm commitment</span>
          </H>
          <div className="space-y-3 text-sm">
            <p><strong>Gate:</strong> {candidate.gate.name}</p>
            <p><strong>Canonical quest:</strong> Day {candidate.quest.day} — {candidate.quest.title}</p>
            <label className="block">Deadline duration
              <select
                aria-label="Deadline duration"
                className={`${field} mt-1`}
                value={durationHours}
                onChange={(event) => setDurationHours(Number(event.target.value))}
              >
                {COMMITMENT_DURATIONS.map((hours) => <option key={hours} value={hours}>{hours} hours</option>)}
              </select>
            </label>
            <p><strong>Time zone:</strong> {timeZone || 'Unavailable'}</p>
            <p><strong>Estimated deadline:</strong> {estimatedDeadline || 'Unavailable'}. This is a local estimate, not the authoritative deadline.</p>
            <p>Accepting creates a commitment, not quest completion. Commitment acceptance grants no rewards or progression.</p>
            {!saveIsSafe && <p className="text-ember" role="alert">Save synchronization required. Resolve it before confirming.</p>}
            {!timeZone && <p className="text-ember" role="alert">A valid IANA time zone could not be determined.</p>}
            {visibleNotice && <p role="alert">
              {visibleNotice.kind === 'authentication' && 'Authentication/verification required.'}
              {visibleNotice.kind === 'save-sync' && 'Save synchronization required.'}
              {visibleNotice.kind === 'storage-error' && 'Could not save operation locally.'}
              {visibleNotice.kind === 'not-queued-offline' && 'Could not verify the account while offline; no operation was queued.'}
              {visibleNotice.kind === 'error' && 'Could not create the operation securely.'}
            </p>}
            <div className="flex flex-wrap gap-2">
              <Btn type="button" disabled={!canInteract || submitting || !timeZone} onClick={confirmAcceptance}>
                {submitting ? 'Submitting…' : 'Confirm commitment'}
              </Btn>
              <Btn type="button" variant="ghost" disabled={submitting} onClick={() => setConfirming(false)}>Cancel</Btn>
            </div>
          </div>
        </Panel>
      )}
    </div>
  )
}

function QuestCard({
  slot,
  label,
  item,
  gate,
  game,
  isToday,
  nowMs,
  timerState,
  commitment,
  isEditing,
  onToggleEdit,
  onEditField,
  onStartQuest,
  onCompleteQuest,
  onRetryQuest,
  reduceMotion,
  serverProgression = false,
}) {
  const strictGate = game?.settings?.strictGateVerification ?? true
  const gateVerified = strictGate && isGateVerifiedQuest(item, slot)
  const canonicalDone = isCanonicalQuestCompleted(item, gate, game)
  const localDone = gateVerified ? false : Boolean(item?.completedAt)
  const resolved = resolveQuestStatus(item, {
    slotKey: slot,
    nowMs,
    localCompleted: localDone,
    canonicalCompleted: canonicalDone,
    timerState,
    commitment: item?.kind === 'main' ? commitment : null,
  })
  const rewards = resolveQuestRewards(item, gate, game?.settings?.difficulty)
  const typeMeta = getSlotTypeMeta(item?.kind)
  const countdownText = formatCountdown(resolved.remainingMs)
  const progressRatio = resolved.totalMs && resolved.remainingMs !== null
    ? Math.max(0, Math.min(1, resolved.remainingMs / resolved.totalMs))
    : null

  const attrEntries = Object.entries(rewards.attributes || {}).filter(([, val]) => Number(val) > 0)

  const cardSurface = resolved.status === 'completed'
    ? 'border-emerald-400/35 bg-emerald-500/[0.05] shimmer-accept'
    : resolved.status === 'overdue' || resolved.status === 'failed' || resolved.atRisk
      ? 'border-ember/50 bg-ember/[0.06]'
      : resolved.status === 'active'
        ? 'border-amber-300/45 bg-amber-300/[0.05]'
        : 'border-white/10 bg-white/[0.025]'

  const statusTone = resolved.status === 'completed'
    ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
    : resolved.status === 'overdue' || resolved.status === 'failed' || resolved.atRisk
      ? 'border-ember/50 bg-ember/15 text-ember'
      : resolved.status === 'active'
        ? 'border-amber-300/45 bg-amber-300/15 text-amber-200'
        : 'border-white/15 bg-white/[0.04] text-muted'

  return (
    <motion.article
      layout={!reduceMotion}
      className={`rounded-xl border p-4 transition-colors ${cardSurface}`}
    >
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 flex items-start gap-3">
          {gate && (item.kind === 'main' || item.kind === 'boss') && (
            <div className="shrink-0 mt-0.5">
              <GateEmblem gate={gate} size="tiny" state={resolved.status === 'completed' ? 'completed' : 'active'} />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                {label}
              </span>
              <span className="rounded-md border border-amber-300/20 bg-amber-300/[0.06] px-2 py-0.5 text-[11px] font-medium text-amber-200/90">
                {typeMeta.tag}
              </span>
              {(item?.kind === 'main' || item?.kind === 'boss') && (
                <span className="rounded-md border border-ancient/40 bg-ancient/10 px-2 py-0.5 text-[11px] font-medium text-ancient">
                  Core Gate
                </span>
              )}
              {item?.source === 'personalized' && item?.kind !== 'main' && item?.kind !== 'boss' && (
                <span className="rounded-md border border-cosmic/35 bg-cosmic/10 px-2 py-0.5 text-[11px] font-medium text-cosmic">
                  For your path
                </span>
              )}
              <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono tabular-nums text-[11px] ${statusTone}`}>
                {resolved.status === 'completed' && <><span aria-hidden="true">✓</span> COMPLETED</>}
                {resolved.status === 'active' && !resolved.atRisk && <><span aria-hidden="true">◉</span> ACTIVE</>}
                {resolved.status === 'active' && resolved.atRisk && <><span aria-hidden="true">⚠</span> {countdownText || 'CLOSING SOON'}</>}
                {resolved.status === 'overdue' && <><span aria-hidden="true">◉</span> OVERDUE</>}
                {resolved.status === 'lapsed' && <><span aria-hidden="true">○</span> LAPSED</>}
                {resolved.status === 're-entry' && <><span aria-hidden="true">↺</span> RE-ENTRY</>}
                {resolved.status === 'failed' && <><span aria-hidden="true">✕</span> MISSED</>}
                {(resolved.status === 'pending' || resolved.status === 'suggested') && QUEST_STATUS_META.pending.label}
              </span>
            </div>
            <h3 className="mt-1.5 font-display text-base sm:text-lg text-ink leading-snug">
              {label} — {item.title}
            </h3>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleEdit}
          aria-expanded={isEditing}
          aria-label={`Edit ${label} quest`}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-muted hover:text-ink hover:border-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50"
        >
          <span aria-hidden="true">✎</span>
          <span>{isEditing ? 'Done' : 'Edit'}</span>
        </button>
      </div>

      {/* Body: Read mode objective + reward pills */}
      <div className="mt-3 space-y-3">
        <p className="text-sm text-ink/85 leading-relaxed max-w-prose">
          {item.task}
        </p>
        {item?.source === 'personalized' && item?.whyThisQuest && (
          <p className="text-xs text-cosmic/90 italic">
            {item.whyThisQuest}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-xs">
          {serverProgression && item?.rewardPendingApproval ? (
            <span className="rounded-md border border-white/15 bg-white/[0.04] px-2.5 py-0.5 text-muted">
              No XP reward yet (awaiting approval)
            </span>
          ) : rewards.xp > 0 && (
            <span className="rounded-md border border-amber-300/30 bg-amber-300/10 px-2.5 py-0.5 text-amber-200">
              +{rewards.xp} XP
            </span>
          )}
          {attrEntries.slice(0, 2).map(([attrKey, val]) => (
            <span key={attrKey} className="rounded-md border border-cosmic/30 bg-cosmic/10 px-2 py-0.5 text-cosmic">
              +{val} {ATTRIBUTE_LABELS[attrKey] || attrKey}
            </span>
          ))}
          <span className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-muted">
            ~{item.minutes} min
          </span>
          {countdownText && resolved.status !== 'completed' && resolved.status !== 'failed' && (
            <span className={`rounded-md border px-2 py-0.5 ${
              resolved.atRisk || resolved.overdue
                ? 'border-ember/40 bg-ember/15 text-ember'
                : 'border-amber-300/25 bg-amber-300/[0.07] text-amber-200'
            }`}>
              {countdownText} left
            </span>
          )}
        </div>

        {/* Shrinking countdown progress bar when active or deadline exists */}
        {progressRatio !== null && resolved.status !== 'completed' && resolved.status !== 'failed' && (
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
            <div
              className={`h-full transition-all duration-500 ${
                resolved.atRisk || resolved.overdue ? 'bg-ember' : 'bg-amber-300'
              }`}
              style={{ width: `${Math.round(progressRatio * 100)}%` }}
            />
          </div>
        )}

        {/* Calm Overdue Banner (no reduction / no penalty) */}
        {resolved.status === 'overdue' && (
          <div role="status" className="rounded-lg border border-amber-300/25 bg-amber-300/[0.06] px-3 py-2 text-xs text-ink/85">
            {QUEST_COPY.overdue}
          </div>
        )}

        {/* Penalty / Missed callout (legacy local only) */}
        {!serverProgression && (game?.settings?.penaltySystem ?? true) && resolved.penalty && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs">
            <div className="space-y-0.5">
              <p className="font-mono tabular-nums font-semibold text-ember">
                {resolved.penalty.xpLoss ? `−${Math.abs(resolved.penalty.xpLoss)} XP` : 'Penalty applied'}
                {resolved.penalty.streakImpact ? ` · ${resolved.penalty.streakImpact}` : ''}
              </p>
              {resolved.penalty.reason && <p className="text-ink/80">{resolved.penalty.reason}</p>}
            </div>
            {onRetryQuest && (
              <Btn type="button" variant="ghost" onClick={onRetryQuest}>
                Recover
              </Btn>
            )}
          </div>
        )}

        {/* Action row */}
        {isToday && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {gateVerified ? (
              <>
                {gate && resolved.status !== 'completed' && (
                  <a
                    href={`#/gate/${gate.id}`}
                    className="inline-flex items-center gap-1 rounded-lg px-4 py-2 min-h-[44px] font-semibold transition-colors bg-gradient-to-b from-[#e0c383] to-ancient text-void hover:shadow-[0_0_18px_rgba(200,169,107,0.45)]"
                  >
                    Open Stage →
                  </a>
                )}
                {(resolved.status === 'pending' || resolved.status === 'suggested' || resolved.status === 're-entry') && (
                  <Btn type="button" variant="ghost" onClick={onStartQuest}>
                    Start Quest
                  </Btn>
                )}
                {resolved.status === 'overdue' && (
                  <Btn type="button" variant="ghost" onClick={onStartQuest}>
                    Resume
                  </Btn>
                )}
                {resolved.status !== 'completed' && (
                  <span className="text-xs text-muted">
                    Auto-completes when Stage is accepted
                  </span>
                )}
              </>
            ) : (
              <>
                {(resolved.status === 'pending' || resolved.status === 'suggested' || resolved.status === 're-entry') && (
                  <>
                    <Btn type="button" onClick={onStartQuest}>
                      Start Quest
                    </Btn>
                    {!serverProgression && (
                      <Btn type="button" variant="ghost" onClick={onCompleteQuest}>
                        Complete Quest
                      </Btn>
                    )}
                  </>
                )}
                {resolved.status === 'active' && (
                  <Btn type="button" onClick={onCompleteQuest}>
                    Complete Quest
                  </Btn>
                )}
                {resolved.status === 'overdue' && (
                  <>
                    <Btn type="button" onClick={onCompleteQuest}>
                      Complete Now
                    </Btn>
                    {!serverProgression && (
                      <Btn type="button" variant="ghost" onClick={onStartQuest}>
                        Resume
                      </Btn>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Inline Edit Inputs (collapsed/hidden in Read Mode, preserved in DOM for form/test selectors) */}
      <div className={isEditing ? 'mt-3 space-y-2 border-t border-white/10 pt-3' : 'hidden'}>
        <label className="block text-sm text-muted">Task
          <textarea
            className={`${field} mt-1`}
            rows={2}
            tabIndex={isEditing ? 0 : -1}
            value={item.task}
            onChange={(e) => onEditField('task', e.target.value)}
          />
        </label>
        <label className="block text-sm text-muted w-36">Minutes
          <input
            type="number"
            min={5}
            max={180}
            className={`${field} mt-1 font-mono tabular-nums`}
            tabIndex={isEditing ? 0 : -1}
            value={item.minutes}
            onChange={(e) => onEditField('minutes', e.target.value)}
          />
        </label>
      </div>
    </motion.article>
  )
}

function PlanEditor({
  title,
  plan,
  isSaved,
  onSave,
  gate,
  game,
  accountKey,
  isToday = false,
  todayOverview = null,
}) {
  const reduceMotion = useReducedMotion()
  const {
    commitmentOverview,
    commitmentAccount,
    auth,
    serverProgression,
    acceptDailyQuest,
    completeDailyQuest,
  } = useGameStore()
  const activeDateKey = plan?.dateKey || todayKey()
  const [p, setP] = useState(plan)
  const [dirty, setDirty] = useState(false)
  const [editingSlots, setEditingSlots] = useState({})
  const [timers, setTimers] = useState(() => (isToday && !serverProgression ? loadQuestTimers(activeDateKey) : {}))
  const [completionToast, setCompletionToast] = useState(null)
  const [questNotice, setQuestNotice] = useState(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const bellRungRef = useRef(new Set())

  useEffect(() => {
    if (!dirty) setP(plan)
  }, [plan, dirty])

  const account = typeof auth?.username === 'string' ? auth.username.trim().toLowerCase() : null
  const activeCommitment = account && commitmentAccount === account ? commitmentOverview?.active : null

  const hasServerActiveTimers = serverProgression && SLOTS.some(([slot]) => p?.[slot]?.status === 'active' && p?.[slot]?.startedAt)
  const hasActiveTimers = Object.values(timers).some((t) => typeof t?.startedAt === 'number') || hasServerActiveTimers
  useEffect(() => {
    if (!isToday && !hasActiveTimers) return undefined
    const interval = setInterval(() => {
      const currentDay = todayKey()
      if (isToday && !serverProgression && currentDay !== activeDateKey) {
        setTimers({})
        clearQuestTimers()
        return
      }
      const now = Date.now()
      setNowMs(now)
      if (isToday && (game?.settings?.timerBell ?? true)) {
        if (serverProgression) {
          for (const [slotKey] of SLOTS) {
            const item = p?.[slotKey]
            if (item?.status !== 'active' || !item?.deadlineAt || bellRungRef.current.has(slotKey)) continue
            if (Date.parse(item.deadlineAt) <= now) {
              bellRungRef.current.add(slotKey)
              playTimerBell()
            }
          }
        } else {
          for (const [slotKey, t] of Object.entries(timers)) {
            if (typeof t?.startedAt !== 'number' || bellRungRef.current.has(slotKey)) continue
            const remainingSec = (Number(t.durationMinutes) || 15) * 60 - Math.floor((now - t.startedAt) / 1000)
            if (remainingSec <= 0) {
              bellRungRef.current.add(slotKey)
              playTimerBell()
            }
          }
        }
      }
    }, 1000)
    return () => clearInterval(interval)
  }, [isToday, hasActiveTimers, activeDateKey, timers, game?.settings?.timerBell, serverProgression, p])

  const edit = (slot, k, v) => {
    setP((x) => ({ ...x, [slot]: { ...x[slot], [k]: v } }))
    setDirty(true)
  }

  const persistPlan = (nextPlan, markClean = true) => {
    const clean = { ...nextPlan }
    for (const [slot] of SLOTS) {
      if (!clean[slot]) continue
      const minutes = Math.min(180, Math.max(5, Math.round(Number(clean[slot].minutes)) || 5))
      clean[slot] = { ...clean[slot], minutes, task: String(clean[slot].task || '').slice(0, 400) }
    }
    onSave(clean)
    setP(clean)
    if (markClean) setDirty(false)
  }

  const save = () => persistPlan(p, true)

  const startQuest = async (slot) => {
    const item = p[slot]
    if (!item) return
    bellRungRef.current.delete(slot)
    setQuestNotice(null)
    if (serverProgression && isToday && typeof acceptDailyQuest === 'function') {
      const res = await acceptDailyQuest(slot, activeDateKey)
      if (!res?.ok) {
        setQuestNotice(res?.message || 'Could not start this quest right now.')
      }
      return
    }
    const next = {
      ...timers,
      [slot]: {
        startedAt: Date.now(),
        durationMinutes: Number(item.timeLimitMinutes) || Number(item.minutes) || 15,
        dateKey: activeDateKey,
      },
    }
    setTimers(next)
    if (isToday) saveQuestTimers(next, activeDateKey)
  }

  const completeQuest = async (slot) => {
    const item = p[slot]
    const strictGate = game?.settings?.strictGateVerification ?? true
    if (!item || (strictGate && isGateVerifiedQuest(item, slot))) return
    setQuestNotice(null)
    if (serverProgression && isToday && typeof completeDailyQuest === 'function') {
      const res = await completeDailyQuest(slot, activeDateKey)
      if (!res?.ok) {
        const extra = res?.remainingSeconds ? ` (${res.remainingSeconds}s remaining)` : ''
        setQuestNotice(`${res?.message || QUEST_COPY.tooShort}${extra}`)
        return
      }
      setCompletionToast({
        slot,
        title: item.title,
        xp: Number(res.awardedXp) || 0,
        rewardPendingApproval: Boolean(res.rewardPendingApproval),
      })
      return
    }
    const rewards = resolveQuestRewards(item, gate, game?.settings?.difficulty)
    const nextPlan = {
      ...p,
      [slot]: { ...item, completedAt: new Date().toISOString(), status: 'completed' },
    }
    const nextTimers = { ...timers }
    delete nextTimers[slot]
    setTimers(nextTimers)
    if (isToday) saveQuestTimers(nextTimers, activeDateKey)
    persistPlan(nextPlan, true)
    setCompletionToast({
      slot,
      title: item.title,
      xp: rewards.xp,
    })
  }

  const retryQuest = (slot) => {
    const item = p[slot]
    if (!item) return
    const nextPlan = {
      ...p,
      [slot]: { ...item, status: 'pending', overdue: false, atRisk: false, penalty: null },
    }
    setP(nextPlan)
    startQuest(slot)
  }

  const activeSlots = SLOTS.filter(([slot]) => Boolean(p[slot]))
  const completedCount = activeSlots.filter(([slot]) => {
    const item = p[slot]
    const strictGate = game?.settings?.strictGateVerification ?? true
    const gateVerified = strictGate && isGateVerifiedQuest(item, slot)
    return resolveQuestStatus(item, {
      slotKey: slot,
      nowMs,
      localCompleted: gateVerified ? false : Boolean(item?.completedAt),
      canonicalCompleted: isCanonicalQuestCompleted(item, gate, game),
      timerState: timers[slot],
      commitment: item?.kind === 'main' ? activeCommitment : null,
    }).status === 'completed'
  }).length

  const totalMinutes = activeSlots.reduce((sum, [slot]) => sum + (Number(p[slot]?.minutes) || 0), 0)
  const dailyMaxMinutes = todayOverview?.dailyLimit?.maxMinutes || null
  const resetMs = msUntilEndOfDay(new Date(nowMs))

  const activeTimerSlot = serverProgression
    ? activeSlots.find(([slot]) => p?.[slot]?.status === 'active' && Boolean(p?.[slot]?.deadlineAt))
    : activeSlots.find(([slot]) => Boolean(timers[slot]?.startedAt))
  const activeTimerRemaining = activeTimerSlot
    ? formatCountdown(
        serverProgression
          ? Date.parse(p[activeTimerSlot[0]].deadlineAt) - nowMs
          : timers[activeTimerSlot[0]].startedAt
            + timers[activeTimerSlot[0]].durationMinutes * 60 * 1000
            - nowMs,
      )
    : null

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <H className="mb-0">{title}</H>
        <div className="flex items-center gap-2">
          <Btn onClick={save} disabled={!dirty && isSaved}>{isSaved ? 'Update plan' : 'Save plan'}</Btn>
          <span className="text-xs text-muted" role="status">{dirty ? 'Unsaved changes' : isSaved ? 'Saved' : 'Draft — not saved yet'}</span>
        </div>
      </div>

      {/* Active Quest HUD */}
      {isToday && (
        <div className="mb-4 rounded-xl border border-amber-300/20 bg-white/[0.025] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono tabular-nums text-sm font-semibold text-ink">
                {completedCount} / {activeSlots.length} Quests Complete
              </span>
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono tabular-nums text-xs text-muted">
                {totalMinutes} min planned{dailyMaxMinutes ? ` / ${dailyMaxMinutes} min cap` : ''}
              </span>
              {activeTimerSlot && activeTimerRemaining && (
                <span className="rounded-md border border-amber-300/35 bg-amber-300/10 px-2.5 py-0.5 font-mono tabular-nums text-xs text-amber-200">
                  ◉ {activeTimerSlot[1]}: {activeTimerRemaining} left
                </span>
              )}
            </div>
            <span className="font-mono tabular-nums text-xs text-muted">
              Day resets in {formatCountdown(resetMs)}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${activeSlots.length ? Math.round((completedCount / activeSlots.length) * 100) : 0}%`,
                background: 'var(--aura-accent, #d4a84b)',
              }}
            />
          </div>
        </div>
      )}

      {/* Quest Notice (e.g., too-short minimum time) */}
      {questNotice && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/35 bg-amber-300/10 px-3.5 py-2.5 text-sm text-ink">
          <span>{questNotice}</span>
          <button
            type="button"
            onClick={() => setQuestNotice(null)}
            className="text-xs text-muted hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Completion Toast */}
      <AnimatePresence>
        {completionToast && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-200"
          >
            <span>
              <strong>✓ {completionToast.title}</strong> marked complete
              {completionToast.rewardPendingApproval
                ? <span className="ml-2 text-xs text-muted">No XP reward yet (awaiting approval)</span>
                : completionToast.xp > 0 && <span className="ml-2 font-mono tabular-nums text-amber-200">+{completionToast.xp} XP preview</span>}
            </span>
            <button
              type="button"
              onClick={() => setCompletionToast(null)}
              className="text-xs text-emerald-200/80 hover:text-emerald-100"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quest Cards */}
      <div className="space-y-3">
        {SLOTS.map(([slot, label]) => {
          const s = p[slot]
          if (!s) return <p key={slot} className="text-sm text-muted">{label}: this Gate’s work is complete.</p>
          return (
            <QuestCard
              key={slot}
              slot={slot}
              label={label}
              item={s}
              gate={gate}
              game={game}
              isToday={isToday}
              nowMs={nowMs}
              timerState={serverProgression ? null : timers[slot]}
              commitment={activeCommitment}
              isEditing={Boolean(editingSlots[slot])}
              onToggleEdit={() => setEditingSlots((prev) => ({ ...prev, [slot]: !prev[slot] }))}
              onEditField={(k, v) => edit(slot, k, v)}
              onStartQuest={() => startQuest(slot)}
              onCompleteQuest={() => completeQuest(slot)}
              onRetryQuest={() => retryQuest(slot)}
              reduceMotion={reduceMotion}
              serverProgression={serverProgression}
            />
          )
        })}
      </div>

      {isToday && (
        <CommitmentAcceptance
          key={accountKey}
          game={game}
          suggestion={p.morning}
        />
      )}
    </Panel>
  )
}

export default function Plan() {
  const {
    game,
    savePlan,
    auth,
    refreshServerProgression,
    serverProgression,
    lapsedQuests,
    restartDailyQuest,
    acceptDailyQuest,
  } = useGameStore()
  const reduceMotion = useReducedMotion()
  const [todayOverview, setTodayOverview] = useState(null)
  const [tomorrowOpen, setTomorrowOpen] = useState(false)

  useEffect(() => {
    let active = true
    if (!auth?.token || typeof refreshServerProgression !== 'function') return () => { active = false }
    Promise.resolve(refreshServerProgression())
      .then((res) => {
        if (active && res && typeof res === 'object' && res.dateKey) {
          setTodayOverview(res)
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [auth?.token, refreshServerProgression])

  const accountKey = auth?.username?.trim().toLowerCase() || 'anonymous'
  const today = todayOverview?.dateKey || todayKey()
  const tomorrow = addDays(today, 1)
  const tmrwDate = new Date(); tmrwDate.setDate(tmrwDate.getDate() + 1)
  const gate = getGateByPosition(game.player.currentArcana, game.player.currentGate)

  const todayPlan = useMemo(() => {
    if (!gate) return null
    const base = generateDailyPlan(game, today)
    const gateRec = game.progress.gates?.[gate.id]
    const completedTodayStage = !game.progress.dailyPlans[today]
      ? gate.days.find((d) => gateRec?.days?.[d.day]?.completedDate === today)
      : null

    if (completedTodayStage && base.morning?.kind === 'main') {
      return {
        ...base,
        morning: {
          ...base.morning,
          id: completedTodayStage.id,
          title: `Day ${completedTodayStage.day} — ${completedTodayStage.title}`,
          task: completedTodayStage.task,
          minutes: Math.min(game.settings?.dailyDuration || 25, completedTodayStage.durationMinutes),
          rewards: completedTodayStage.rewards || base.morning.rewards,
          attributes: completedTodayStage.attributes || base.morning.attributes,
        },
      }
    }

    if (
      !game.progress.dailyPlans[today]
      && todayOverview?.nextStage
      && todayOverview.activeGateId === gate.id
      && base.morning?.kind === 'main'
    ) {
      const catalogStage = getQuest(gate.id, todayOverview.nextStage.id)?.quest
      return {
        ...base,
        morning: {
          ...base.morning,
          id: todayOverview.nextStage.id,
          title: `Day ${todayOverview.nextStage.day} — ${todayOverview.nextStage.title}`,
          task: catalogStage?.task || base.morning.task,
          rewards: catalogStage?.rewards || base.morning.rewards,
          attributes: catalogStage?.attributes || base.morning.attributes,
        },
      }
    }
    if (serverProgression && game.progress?.dailyQuests?.[today]) {
      const serverDay = game.progress.dailyQuests[today]
      return {
        ...base,
        ...(serverDay.morning ? { morning: { ...base.morning, ...serverDay.morning } } : {}),
        ...(serverDay.afternoon ? { afternoon: { ...base.afternoon, ...serverDay.afternoon } } : {}),
        ...(serverDay.evening ? { evening: { ...base.evening, ...serverDay.evening } } : {}),
      }
    }
    return base
  }, [game, today, todayOverview, gate, serverProgression])

  if (!gate) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-3xl text-ancient">Daily Quests</h1>
        <p role="alert" className="text-sm text-ember">No canonical current Gate is available. Commitment acceptance is disabled.</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted">Active Quest Log</p>
          <h1 className="font-display text-3xl text-ancient">Daily Quests</h1>
        </div>
        {todayOverview?.dailyStageLimit && (
          <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 font-mono tabular-nums text-xs text-muted">
            Daily stages: {todayOverview.completedTodayCount ?? 0} / {todayOverview.dailyStageLimit}
          </span>
        )}
      </div>

      {!isAvailableOn(game.settings) && (
        <p className="text-sm text-muted">Today is a rest day in your schedule. Practice is still allowed; rest is part of the path.</p>
      )}

      {serverProgression && Array.isArray(lapsedQuests) && lapsedQuests.length > 0 && (
        <Panel>
          <div className="space-y-2">
            <h2 className="font-display text-base text-ink">Gentle Re-entry</h2>
            <p className="text-xs text-muted">{QUEST_COPY.lapsed}</p>
            <div className="space-y-2 pt-1">
              {lapsedQuests.map((lq) => (
                <div key={`${lq.dateKey}-${lq.slot}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-xs">
                  <div>
                    <span className="font-mono text-muted mr-2">{lq.dateKey} · {lq.slot}</span>
                    <span className="text-ink font-medium">{lq.title}</span>
                    {lq.status === 're-entry' && (
                      <p className="text-muted mt-0.5">{QUEST_COPY.reEntry}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {lq.status === 'lapsed' && typeof restartDailyQuest === 'function' && (
                      <Btn type="button" variant="ghost" onClick={() => restartDailyQuest(lq.slot, lq.dateKey)}>
                        Restart gently
                      </Btn>
                    )}
                    {lq.status === 're-entry' && typeof acceptDailyQuest === 'function' && (
                      <Btn type="button" onClick={() => acceptDailyQuest(lq.slot, lq.dateKey)}>
                        Accept
                      </Btn>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Panel>
      )}

      <PlanEditor
        key={`${today}-${Boolean(game.progress.dailyPlans[today])}-${todayOverview?.nextStage?.id || 'local'}`}
        title={`Today · ${today}`}
        plan={todayPlan}
        isSaved={Boolean(game.progress.dailyPlans[today])}
        onSave={savePlan}
        gate={gate}
        game={game}
        accountKey={accountKey}
        isToday
        todayOverview={todayOverview}
      />

      {/* Collapsible Tomorrow Drawer */}
      <div className="rounded-xl border border-white/10 bg-white/[0.02] overflow-hidden">
        <button
          type="button"
          onClick={() => setTomorrowOpen((open) => !open)}
          aria-expanded={tomorrowOpen}
          className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50"
        >
          <span className="font-display text-sm tracking-wide text-ink">
            Plan Tomorrow · <span className="font-mono tabular-nums text-muted">{tomorrow}{isAvailableOn(game.settings, tmrwDate) ? '' : ' (rest day)'}</span>
          </span>
          <span aria-hidden="true" className="text-xs text-muted">
            {tomorrowOpen ? '▴' : '▾'}
          </span>
        </button>

        <AnimatePresence initial={false}>
          {tomorrowOpen && (
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={reduceMotion ? undefined : { opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="border-t border-white/10 p-3"
            >
              <PlanEditor
                key={`${tomorrow}-${Boolean(game.progress.dailyPlans[tomorrow])}`}
                title={`Tomorrow · ${tomorrow}${isAvailableOn(game.settings, tmrwDate) ? '' : ' (rest day)'}`}
                plan={generateDailyPlan(game, tomorrow)}
                isSaved={Boolean(game.progress.dailyPlans[tomorrow])}
                onSave={savePlan}
                gate={gate}
                game={game}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
