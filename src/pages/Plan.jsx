import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '@/store/useGameStore'
import { generateDailyPlan } from '@/services/quests/dailyPlan'
import { isAvailableOn } from '@/services/settings/settings'
import { todayKey, addDays } from '@/utils/dates'
import { Panel, H, Btn } from '@/components/ui'
import { getGateByPosition, getQuest } from '@/data/catalog'
import { GateEmblem } from '@/components/ProgressionIdentity'

const SLOTS = [['morning', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening']]
const COMMITMENT_DURATIONS = [24, 48, 72]
const field = 'w-full rounded-lg bg-obsidian-2 border border-ancient-dim/40 px-3 py-2 text-ink'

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

function CommitmentAcceptance({ game, suggestion }) {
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
    <div className="mt-4 space-y-3">
      {candidate && (
        <div className="rounded-lg border border-ancient-dim/40 p-3 space-y-2">
          <p className="text-sm font-semibold">Commit to today’s actionable stage</p>
          {!account && <p className="text-sm text-muted">Sign in with a verified account to make a commitment.</p>}
          {account && !accountScopeMatches && <p className="text-sm text-muted">Checking the commitment queue for this account…</p>}
          {account && accountScopeMatches && !saveIsSafe && (
            <p className="text-sm text-ember" role="status">
              Save synchronization required. Finish uploading the latest save or resolve the save conflict before accepting.
            </p>
          )}
          {queueLoadError && <p className="text-sm text-ember" role="alert">Could not verify the local commitment queue. No new operation was created.</p>}
          {queueLoaded && canonicalActive && (
            <div role="status" className="text-sm">
              <strong>Commitment confirmed</strong>
              {canonicalActive.deadlineAt && <p>Server deadline: {formatDeadline(canonicalActive.deadlineAt, timeZone) || canonicalActive.deadlineAt}</p>}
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

function PlanEditor({ title, plan, isSaved, onSave, gate, game, accountKey, isToday = false }) {
  const [p, setP] = useState(plan)
  const [dirty, setDirty] = useState(false)
  const edit = (slot, k, v) => { setP((x) => ({ ...x, [slot]: { ...x[slot], [k]: v } })); setDirty(true) }
  const save = () => {
    const clean = { ...p }
    for (const [slot] of SLOTS) {
      if (!clean[slot]) continue
      const minutes = Math.min(180, Math.max(5, Math.round(Number(clean[slot].minutes)) || 5))
      clean[slot] = { ...clean[slot], minutes, task: String(clean[slot].task || '').slice(0, 400) }
    }
    onSave(clean); setP(clean); setDirty(false)
  }
  return (
    <Panel>
      <H>{title}</H>
      <div className="space-y-4">
        {SLOTS.map(([slot, label]) => {
          const s = p[slot]
          if (!s) return <p key={slot} className="text-sm text-muted">{label}: this Gate’s work is complete.</p>
          return (
            <div key={slot} className="space-y-1">
              <p className="font-display">{gate && <GateEmblem gate={gate} size="tiny" state="active" />}{label} — {s.title}</p>
              <label className="block text-sm text-muted">Task
                <textarea className={field} rows={2} value={s.task} onChange={(e) => edit(slot, 'task', e.target.value)} />
              </label>
              <label className="block text-sm text-muted w-32">Minutes
                <input type="number" min={5} max={180} className={field} value={s.minutes} onChange={(e) => edit(slot, 'minutes', e.target.value)} />
              </label>
            </div>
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
      <div className="mt-4 flex items-center gap-3">
        <Btn onClick={save} disabled={!dirty && isSaved}>{isSaved ? 'Update plan' : 'Save plan'}</Btn>
        <span className="text-xs text-muted" role="status">{dirty ? 'Unsaved changes' : isSaved ? 'Saved' : 'Draft — not saved yet'}</span>
      </div>
    </Panel>
  )
}

export default function Plan() {
  const { game, savePlan, auth, serverProgression } = useGameStore()
  const [planBlockMsg, setPlanBlockMsg] = useState(null)
  const guardedSavePlan = (p) => {
    if (serverProgression) {
      setPlanBlockMsg("This isn't available yet while server progress is on")
      return
    }
    setPlanBlockMsg(null)
    savePlan(p)
  }
  const accountKey = auth?.username?.trim().toLowerCase() || 'anonymous'
  const today = todayKey()
  const tomorrow = addDays(today, 1)
  const tmrwDate = new Date(); tmrwDate.setDate(tmrwDate.getDate() + 1)
  const gate = getGateByPosition(game.player.currentArcana, game.player.currentGate)
  if (!gate) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-3xl text-ancient">Daily Plan</h1>
        <p role="alert" className="text-sm text-ember">No canonical current Gate is available. Commitment acceptance is disabled.</p>
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl text-ancient">Daily Plan</h1>
      {!isAvailableOn(game.settings) && <p className="text-sm text-muted">Today is a rest day in your schedule. Practice is still allowed; rest is part of the path.</p>}
      {planBlockMsg && <p role="alert" className="text-sm text-ember">{planBlockMsg}</p>}
      <PlanEditor
        key={`${today}-${Boolean(game.progress.dailyPlans[today])}`}
        title={`Today · ${today}`}
        plan={generateDailyPlan(game, today)}
        isSaved={Boolean(game.progress.dailyPlans[today])}
        onSave={guardedSavePlan}
        gate={gate}
        game={game}
        accountKey={accountKey}
        isToday
      />
      <PlanEditor
        key={`${tomorrow}-${Boolean(game.progress.dailyPlans[tomorrow])}`}
        title={`Tomorrow · ${tomorrow}${isAvailableOn(game.settings, tmrwDate) ? '' : ' (rest day)'}`}
        plan={generateDailyPlan(game, tomorrow)}
        isSaved={Boolean(game.progress.dailyPlans[tomorrow])}
        onSave={guardedSavePlan}
        gate={gate}
        game={game}
      />
    </div>
  )
}
