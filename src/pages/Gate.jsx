import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, Link, Navigate } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useGameStore } from '@/store/useGameStore'
import { getGateById } from '@/data/catalog'
import { GMP } from '@/config/gmp'
import { todayKey } from '@/utils/dates'
import { getGateMastery } from '@/services/progression/engine'
import { ritualSpec, ritualResult, liveAttempt } from '@/services/progression/ritual'
import Ceremony from '@/components/Ceremony'
import Emblem from '@/components/Emblem'
import { GateEmblem } from '@/components/ProgressionIdentity'
import RubricLive from '@/components/RubricLive'
import AdvisoryFeedback from '@/components/AdvisoryFeedback'
import RewardBreakdown from '@/components/RewardBreakdown'
import { requestSemanticAdvisory } from '@/services/evaluation/advisory'
import { protocolFor, narrativeOf } from '@/services/evaluation/protocol'
import { EVAL } from '@/config/evaluation'
import { Panel, H, Btn, Bar, AnimatedNumber, StaggerGroup, StaggerItem } from '@/components/ui'
import { ROUTES } from '@/config/routes'

const ERR = {
  'stage-locked': 'Finish the previous stage first.',
  'daily-stage-limit': `You have already completed ${GMP.maxStagesPerDay} stages today. The next one opens tomorrow.`,
  'locked-gate': 'This Gate is still locked.',
  'already-complete': 'This stage is already complete.',
  'missing-quest': 'This stage could not be found.',
  'invalid-idempotency-key': 'Could not verify this submission key. Please try again.',
  'idempotency-conflict': 'A different submission already used this key. Please refresh and try again.',
  'needs-revision': 'Almost there. This needs a little more detail before it can be accepted.',
  'not-accepted': 'Almost there. This needs a little more detail before it can be accepted.',
  'network-error': 'Could not reach the server. Your draft is saved — please try again.',
  unauthorized: 'Please sign in again to submit this stage.',
  'server-error': 'The server could not complete this submission. Your draft is saved — please try again.',
}
const SEMANTIC_CHECK_COPY = {
  SEMANTIC_SCORED: 'Checked by semantic review.',
  SEMANTIC_OFF: 'Checked by keywords and structure: semantic review is off.',
  SEMANTIC_APPROVAL_PENDING: 'Checked by keywords and structure: semantic review is off.',
  SEMANTIC_CONSENT_OFF: 'Checked by keywords and structure: semantic review is turned off in Settings.',
  SEMANTIC_NOT_CONFIGURED: 'Checked by keywords and structure: semantic review is not configured.',
  SEMANTIC_PROVIDER_UNAVAILABLE: 'Checked by keywords and structure: semantic review was unavailable.',
}

const OFF_TOPIC_JUDGE_COPY = "This didn't seem to address this stage's task yet. Re-read the prompt above, describe what you did for it, and try again."

const DIM = [['practice', 'Practice'], ['consistency', 'Consistency'], ['reflection', 'Reflection'], ['application', 'Application'], ['finalTrial', 'Final ritual']]
const BADGE = { sealed: ['Sealed as self-reported · rewards held back', 'text-muted'], accepted: ['Evidence accepted', 'text-cosmic'], 'needs-revision': ['Needs revision', 'text-ember'], none: ['No reflection', 'text-muted'] }

const VERDICT = {
  NEEDS_REVISION: 'Almost there. This needs a little more.',
  INSUFFICIENT_INFORMATION: 'More detail needed before this can be assessed.',
  REVIEW_REQUIRED: 'This could not be checked automatically.',
}
const EVAL_DIMS = [['actionSpecificity', 'Action'], ['taskRelevance', 'Relevance'], ['difficultyAwareness', 'Difficulty'], ['reflectionQuality', 'Reflection']]

function wordCount(str) {
  const trimmed = String(str || '').trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

// Quality and confidence are separate: how good the account is, and how sure the evaluator is about judging it.
function Verdict({ v, attempts }) {
  return (
    <AnimatePresence>
      {v && (
        <motion.div
          key={`${v.decision}-${attempts}`}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          role="status"
          className="rounded-lg border border-ember/40 bg-ember/5 p-3.5 space-y-2.5 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ember/40 bg-ember/10 px-2.5 py-0.5 text-xs font-semibold text-ember">
              {VERDICT[v.decision] || 'Needs revision'}
              {attempts > 1 ? ` (attempt ${attempts})` : ''}
            </span>
            <span className="text-xs font-mono tabular-nums text-muted">
              Quality {v.qualityScore}/100 · {Math.round(v.confidence * 100)}% conf
            </span>
          </div>
          {v.feedback?.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 list-none p-0 m-0">
              {v.feedback.map((f) => (
                <li key={f} className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-ink/90">
                  + {f}
                </li>
              ))}
            </ul>
          )}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs text-muted pt-1">
            {EVAL_DIMS.map(([k, label]) => (
              <div key={k} className="space-y-1 min-w-0">
                <div className="flex justify-between">
                  <dt>{label}</dt>
                  <dd className="font-mono tabular-nums text-ink">{v.dimensions[k]}/100</dd>
                </div>
                <div className="h-1 rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.max(0, v.dimensions[k] || 0))}%`,
                      backgroundColor: 'var(--aura-accent, var(--color-ember))',
                    }}
                  />
                </div>
              </div>
            ))}
          </dl>
          <p className="text-[11px] text-muted">
            Quality <span className="font-mono tabular-nums">{v.qualityScore}/100</span> · evaluator confidence <span className="font-mono tabular-nums">{Math.round(v.confidence * 100)}%</span>. Nothing is lost: revise and try again.
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Stage({ gate, day, rec, ev, available, limitReached }) {
  const { game, complete, revise, seal, serverProgression, submitStageViaServer } = useGameStore()
  const protocol = useMemo(() => protocolFor(day), [day])
  const draft = rec.drafts?.[day.day]
  const [open, setOpen] = useState(Boolean(draft))
  const [fields, setFields] = useState(draft?.fields || {})
  const [verdict, setVerdict] = useState(draft?.evaluation || null)
  const [reviseRubric, setReviseRubric] = useState(null)
  const [reviseCheckedBy, setReviseCheckedBy] = useState(null)
  const [attempts, setAttempts] = useState(draft?.attempts || 0)
  const [text, setText] = useState('')
  const [err, setErr] = useState(null)
  const [checkLine, setCheckLine] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [attemptKey, setAttemptKey] = useState(() => `stage:${day.id}:${crypto.randomUUID()}`)
  const [hasAttempted, setHasAttempted] = useState(false)
  const [advisory, setAdvisory] = useState({ status: 'idle' })
  const entry = rec.days[day.day]
  const done = Boolean(entry?.completedAt)
  const others = gate.days.filter((d) => d.day !== day.day).map((d) => rec.days[d.day]?.reflection || '')
  const narrative = narrativeOf(fields)
  const setField = (id, v) => {
    setFields((p) => ({ ...p, [id]: v }))
    if (hasAttempted) {
      setAttemptKey(`stage:${day.id}:${crypto.randomUUID()}`)
      setHasAttempted(false)
    }
  }
  const submit = async () => {
    if (submitting) return
    setErr(null)
    if (serverProgression) {
      setSubmitting(true)
      setVerdict(null)
      setReviseRubric(null)
      setHasAttempted(true)
      try {
        const res = await submitStageViaServer(gate.id, day.id, fields, day.durationMinutes, attemptKey)
        const line = res.checkedBy === 'semantic'
          ? SEMANTIC_CHECK_COPY.SEMANTIC_SCORED
          : (SEMANTIC_CHECK_COPY[res.semanticStatus] || SEMANTIC_CHECK_COPY.SEMANTIC_OFF)
        setCheckLine(line)
        if (res.ok) {
          setOpen(false)
          setVerdict(null)
          setReviseRubric(null)
          setAttemptKey(`stage:${day.id}:${crypto.randomUUID()}`)
          setHasAttempted(false)
          return
        }
        if (res.error === 'needs-revision' || res.error === 'not-accepted') {
          if (res.rubric) {
            setReviseRubric(res.rubric)
            setReviseCheckedBy(res.checkedBy || 'keywords')
          }
          if (res.alg13Category === 'off-topic') {
            setErr(OFF_TOPIC_JUDGE_COPY)
          } else if (res.evaluation) {
            setVerdict(res.evaluation)
          } else {
            setErr(ERR['needs-revision'])
          }
          setAttempts((n) => n + 1)
          setAttemptKey(`stage:${day.id}:${crypto.randomUUID()}`)
          setHasAttempted(false)
          return
        }
        if (res.error === 'idempotency-conflict') {
          setAttemptKey(`stage:${day.id}:${crypto.randomUUID()}`)
          setHasAttempted(false)
        }
        setErr(ERR[res.error] || ERR['server-error'])
      } finally {
        setSubmitting(false)
      }
      return
    }
    const res = complete(gate.id, day.id, { submission: fields }, day.durationMinutes)
    if (res.ok) {
      setOpen(false)
      setVerdict(null)
      if (game?.settings?.semanticAdvisory) {
        setAdvisory({ status: 'loading' })
        requestSemanticAdvisory({ gateId: gate.id, stageId: day.id, fields }).then((r) => {
          setAdvisory(r.ok ? { status: 'ready', advisory: r.advisory } : { status: 'error', code: r.code })
        })
      }
      return
    }
    if (res.error === 'not-accepted') { setVerdict(res.evaluation); setAttempts((n) => n + 1) } else setErr(ERR[res.error] || 'Could not complete this stage.')
  }
  const sealIt = () => {
    setErr(null)
    if (serverProgression) {
      setErr("This isn't available yet while server progress is on")
      return
    }
    const res = seal(gate.id, day.id, day.durationMinutes)
    if (res.ok) { setOpen(false); setVerdict(null) } else setErr(ERR[res.error] || 'Could not seal this stage.')
  }
  const improve = () => {
    setErr(null)
    if (serverProgression) {
      setErr("This isn't available yet while server progress is on")
      return
    }
    const res = revise(gate.id, day.day, text)
    if (res.ok) { setText(''); setVerdict(null) } else if (res.error === 'not-accepted') setVerdict(res.evaluation); else setErr('Could not save the revision.')
  }
  const badge = ev && BADGE[ev.status]
  const semEval = entry?.semanticEvaluation || null
  const phaseLabel = day.phase === 'trial' ? 'integration' : day.phase
  const showPhaseBadge = phaseLabel && phaseLabel.toLowerCase() !== String(day.title || '').trim().toLowerCase()
  const showObjective = Boolean(
    day.objective
    && day.objective.trim().toLowerCase() !== String(day.title || '').trim().toLowerCase(),
  )
  return (
    <li className="relative">
      <span aria-hidden="true" className={`absolute -left-[34px] top-1 grid h-6 w-6 place-items-center rounded-full border bg-obsidian text-xs ${done ? 'border-ancient text-ancient' : available ? 'border-cosmic text-cosmic accent-glow' : 'border-white/20 text-muted'}`}>{done ? '✓' : available ? '◉' : '○'}</span>
      <div className={`spotlight-card rounded-lg border ${available ? 'p-4 border-cosmic/50 bg-white/[0.03]' : done ? 'p-4 border-ancient/30' : 'px-5 py-3.5 border-white/10 opacity-60'}`}>
        <div className="flex justify-between gap-3">
          <h3 className="font-display">Stage {day.day} · {day.title}</h3>
          {showPhaseBadge && <span className="text-xs text-muted shrink-0 capitalize">{phaseLabel}</span>}
        </div>
        <AnimatePresence>
          {done && (semEval?.tier && semEval.tier !== 'none' ? (
            <motion.p
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="text-xs mt-1 inline-block rounded px-2 py-0.5 border border-ancient/40 bg-ancient/10 text-ancient font-mono tabular-nums shimmer-accept"
            >
              {semEval.tier.toUpperCase()} · {semEval.overallScore}/100 · {semEval.checkedBy === 'semantic' ? 'Semantic review' : 'Structured check'}
            </motion.p>
          ) : badge && (
            <motion.p
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className={`text-xs mt-1 inline-block rounded px-1.5 py-0.5 ${ev?.status === 'accepted' ? 'shimmer-accept' : ''} ${badge[1]}`}
            >
              {badge[0]}{ev.quality != null ? ` · quality ${ev.quality}` : ''}{ev.verification ? ' · self-reported' : ''}
            </motion.p>
          ))}
        </AnimatePresence>
        {checkLine && <p className="text-xs text-muted mt-1" role="status">{checkLine}</p>}
        <AdvisoryFeedback state={advisory} />
        {done && (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-muted">
              {semEval?.rubric
                ? 'View evaluation · Improve this reflection'
                : (ev?.status === 'needs-revision' || ev?.status === 'sealed' ? 'Strengthen this reflection' : 'Improve this reflection')}
            </summary>
            <div className="mt-4 pt-4 border-t border-white/8 space-y-2.5">
              {semEval?.rubric && <RewardBreakdown rubric={semEval.rubric} checkedBy={semEval.checkedBy} />}
              {(ev?.status === 'needs-revision' || ev?.status === 'sealed') && <ul className="text-muted list-disc pl-5">{ev.feedback.map((f) => <li key={f}>{f}</li>)}</ul>}
              <textarea aria-label="Revised reflection" className="w-full rounded-lg bg-obsidian-2 border border-ancient-dim/40 p-2" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
              <RubricLive text={text} gate={gate} phase={day.phase} others={others} />
              <Verdict v={verdict} attempts={0} />
              {err && <p role="alert" className="text-ember">{err}</p>}
              <Btn variant="ghost" disabled={!text.trim()} onClick={improve}>Save revision</Btn>
            </div>
          </details>
        )}
        {available && !done && (
          <>
            {showObjective && <p className="text-sm text-muted mt-1">{day.objective}</p>}
            {limitReached ? <p className="text-sm text-cosmic mt-2">Rest now. The next stage opens tomorrow.</p>
              : !open ? <Btn className="mt-3" onClick={() => setOpen(true)}>Begin · ~{day.durationMinutes} min</Btn> : (
                <AnimatePresence mode="wait">
                  <motion.div
                    key="stage-form"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className="mt-3 space-y-3 w-full"
                  >
                    <p className="text-sm text-ink/90">{day.task}</p>
                    {day.explanation && <p className="text-xs text-muted">{day.explanation}</p>}
                    <div className="space-y-3">
                      {protocol.fields.map((f) => {
                        const val = fields[f.id] || ''
                        const chars = val.length
                        const words = wordCount(val)
                        return (
                          <label
                            key={f.id}
                            className="block w-full rounded-lg border border-white/10 bg-white/[0.02] p-3 transition-colors focus-within:border-[var(--aura-accent,var(--color-cosmic))]"
                          >
                            <span className="block text-sm font-medium text-ink">
                              {f.label}{f.required ? <span className="text-ember" aria-label="required"> *</span> : <span className="text-muted font-normal"> (optional)</span>}
                            </span>
                            <span className="block text-xs text-muted mt-0.5">{f.hint}</span>
                            <textarea
                              className="mt-2 w-full rounded-md bg-obsidian-2/90 border border-white/10 p-2.5 text-sm text-ink focus:outline-none focus:border-[var(--aura-accent,var(--color-cosmic))] transition-colors"
                              rows={3}
                              value={val}
                              onChange={(e) => setField(f.id, e.target.value)}
                            />
                            <span className="mt-1 block text-right text-[11px] font-mono tabular-nums text-muted" aria-hidden="true">
                              {words}w · {chars}c
                            </span>
                          </label>
                        )
                      })}
                    </div>
                    <div className="w-full rounded-md border border-white/5 bg-white/[0.02] px-3 py-2 space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span>Prompt readiness</span>
                        <span className="font-mono tabular-nums text-ink">
                          {protocol.fields.filter((f) => (fields[f.id] || '').trim().length > 0).length} / {protocol.fields.length} answered
                        </span>
                      </div>
                      <div className="h-1 rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.round((protocol.fields.filter((f) => (fields[f.id] || '').trim().length > 0).length / Math.max(1, protocol.fields.length)) * 100)}%`,
                            backgroundColor: 'var(--aura-accent, var(--color-cosmic))',
                          }}
                        />
                      </div>
                    </div>
                    <RubricLive text={narrative} gate={gate} phase={day.phase} others={others} />
                    {reviseRubric
                      ? <RewardBreakdown rubric={reviseRubric} checkedBy={reviseCheckedBy} />
                      : <Verdict v={verdict} attempts={attempts} />}
                    {attempts >= EVAL.recovery.attemptsBeforeSeal && (
                      <div className="rounded-lg border border-white/15 p-3 space-y-2">
                        <p className="text-sm">Did the activity but cannot get the wording accepted?</p>
                        <p className="text-xs text-muted">You can seal this stage as self-reported. It counts as practice and lets you continue, but XP, attributes and mastery credit are held back until you improve the reflection later.</p>
                        <Btn variant="ghost" onClick={sealIt}>Seal as self-reported</Btn>
                      </div>
                    )}
                    <p className="text-xs text-muted">Confirm only once you have really done it. Your account is self-reported: it is checked for clarity and detail, not proven.</p>
                    {err && <p role="alert" className="text-ember text-sm">{err}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      <Btn onClick={submit} disabled={!narrative.trim() || submitting}>
                        {submitting ? 'Checking…' : 'I did it — check and seal this stage'}
                      </Btn>
                      <Btn variant="ghost" onClick={() => setOpen(false)}>Not yet</Btn>
                    </div>
                  </motion.div>
                </AnimatePresence>
              )}
          </>
        )}
      </div>
    </li>
  )
}

export default function Gate() {
  const { gateId } = useParams()
  const { game, lastResult, clearResult, enter, serverProgression } = useGameStore()
  const reduceMotion = useReducedMotion()
  const [gateBlockMsg, setGateBlockMsg] = useState(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const rewardRef = useRef(null)
  const gate = getGateById(gateId)
  useEffect(() => {
    if (lastResult?.rubric && lastResult.gateId === gateId && typeof rewardRef.current?.scrollIntoView === 'function') {
      rewardRef.current.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'center',
      })
    }
  }, [lastResult, gateId, reduceMotion])
  const rec = game.progress.gates[gateId]
  if (!gate) return <Navigate to={ROUTES.journey} replace />
  if (!rec?.unlocked) return <Panel><p>This Gate is locked. Complete the previous Gate first.</p><Link className="underline text-cosmic" to={ROUTES.journey}>Back to the World Tree</Link></Panel>

  const { mastery, signals, evaluation } = getGateMastery(game, gateId)
  const spec = ritualSpec(gate)
  const ritual = ritualResult(rec)
  const stagesDone = gate.days.every((d) => rec.days[d.day]?.completedAt)
  const firstOpen = gate.days.find((d) => !rec.days[d.day]?.completedAt)
  const todayCount = gate.days.filter((d) => rec.days[d.day]?.completedDate === todayKey()).length
  const isCurrent = game.player.currentArcana === gate.arcana && game.player.currentGate === gate.gateNumber
  const resume = liveAttempt(rec.ritual)
  const status = { COMPLETED: 'Gate mastered', IN_PROGRESS: 'In progress', NEEDS_MORE_PRACTICE: 'Needs more practice' }[evaluation.status]

  return (
    <div className="space-y-4">
      {lastResult && <Ceremony r={lastResult} onClose={clearResult} />}
      {lastResult?.rubric && lastResult.gateId === gateId && (
        <div ref={rewardRef}>
          <RewardBreakdown
            rubric={lastResult.rubric}
            rewards={lastResult.rewards}
            checkedBy={lastResult.checkedBy}
            onDismiss={clearResult}
          />
        </div>
      )}
      <Panel className={`ornate accent-${gate.arcana} accent-edge accent-glow flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 min-w-0`}>
        <div className="flex items-center gap-4 min-w-0">
          <Emblem symbol={gate.symbol} value={mastery} size={88} label={`Mastery ${Math.round(mastery * 100)} percent`}>
            <GateEmblem gate={gate} size="chamber" state={isCurrent ? 'active' : evaluation.status === 'COMPLETED' ? 'mastered' : 'available'} />
          </Emblem>
          <div className="min-w-0">
            <p className="engraved text-xs accent-text">{gate.arcana} · Gate {gate.gateNumber} · {gate.archetype}</p>
            <h1 className="font-display text-2xl sm:text-3xl text-ancient truncate">{gate.name}</h1>
            <p className="italic text-sm text-muted max-w-prose">{gate.principle}</p>
          </div>
        </div>
        <div className="flex flex-col lg:items-end gap-2 shrink-0 min-w-0">
          <p className="text-xs text-muted">
            {status} · mastery <span className="font-semibold text-ink"><AnimatedNumber value={Math.round(mastery * 100)} />%</span> / <span className="font-mono tabular-nums">{Math.round(evaluation.threshold * 100)}%</span>
          </p>
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Stage progress">
            {gate.days.map((d) => {
              const isDone = Boolean(rec.days[d.day]?.completedAt)
              const isActive = d.day === firstOpen?.day
              return (
                <span
                  key={d.id}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 ${
                    isDone
                      ? 'border-cosmic/40 bg-cosmic/10 text-cosmic'
                      : isActive
                        ? 'border-[var(--aura-accent,var(--color-ancient))] bg-white/10 text-ink'
                        : 'border-white/10 text-muted opacity-70'
                  }`}
                >
                  {isDone ? '✓' : '·'} Day {d.day}
                </span>
              )
            })}
          </div>
        </div>
      </Panel>

      <Panel className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setDetailsOpen((open) => !open)}
            aria-expanded={detailsOpen}
            className="inline-flex items-center gap-2 text-sm font-medium text-ink hover:text-amber-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50 rounded-md"
          >
            <span>About this Gate &amp; Requirements</span>
            <span aria-hidden="true" className="text-xs text-muted">{detailsOpen ? '▴' : '▾'}</span>
          </button>
          {!isCurrent && !rec.completedAt && (
            <Btn
              variant="ghost"
              onClick={() => {
                if (serverProgression) {
                  setGateBlockMsg("This isn't available yet while server progress is on")
                  return
                }
                enter(gateId)
              }}
            >
              Make this my current Gate
            </Btn>
          )}
        </div>
        {gateBlockMsg && <p role="alert" className="text-sm text-ember mt-2">{gateBlockMsg}</p>}
        <AnimatePresence initial={false}>
          {detailsOpen && (
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={reduceMotion ? undefined : { opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="overflow-hidden"
            >
              <div className="mt-4 pt-4 border-t border-white/8 space-y-5">
                <div className="text-sm text-muted max-w-prose space-y-2">
                  <p className="text-ink/90">{gate.lore}</p>
                  <p>{gate.philosophy}</p>
                  <p>{gate.outcome}</p>
                </div>
                <div>
                  <H>What this Gate requires</H>
                  <ul className="space-y-1 text-sm">
                    {evaluation.checks.map((c) => <li key={c.id} className={c.ok ? 'text-cosmic' : 'text-muted'}><span aria-hidden="true">{c.ok ? '✓' : '○'} </span>{c.text}</li>)}
                  </ul>
                  <dl className="mt-4 space-y-2">
                    {DIM.map(([k, label]) => (
                      <div key={k}><div className="flex justify-between text-xs text-muted"><dt>{label} · weight {Math.round(GMP.weights[k] * 100)}%</dt><dd>{Math.round(signals[k] * 100)}%</dd></div><Bar label={label} value={signals[k]} /></div>
                    ))}
                  </dl>
                  {evaluation.status === 'NEEDS_MORE_PRACTICE' && <p className="text-sm text-ember mt-3">{evaluation.missing[0]?.text}</p>}
                  <p className="text-xs text-muted mt-3">Mastery is evidence of practice and reflection that you recorded. It cannot measure who you have become; you remain the judge of that.</p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Panel>

      <StaggerGroup as="ol" className="relative ml-3 border-l border-white/15 space-y-4 pl-6" aria-label="Stages">
        {gate.days.map((d) => (
          <Stage key={d.id} gate={gate} day={d} rec={rec} ev={evaluation.evidence[d.day]} available={d.day === firstOpen?.day} limitReached={todayCount >= GMP.maxStagesPerDay} />
        ))}
        <StaggerItem as="li" className="relative">
          <span aria-hidden="true" className={`absolute -left-[34px] top-1 grid h-6 w-6 place-items-center rounded-full border bg-obsidian text-xs ${ritual.done ? 'border-ancient text-ancient' : stagesDone ? 'border-ember text-ember accent-glow' : 'border-white/20 text-muted'}`}>✦</span>
          <div className={`ornate spotlight-card rounded-lg border p-5 ${stagesDone ? 'border-ember/50 bg-ember/5' : 'border-white/10 opacity-60'}`}>
            <h3 className="font-display text-xl text-ancient">Final ritual · {spec.name}</h3>
            <p className="text-sm text-muted mt-1">{spec.objective}</p>
            <p className="text-xs text-muted mt-2">A sustained sitting of about {spec.targetMinutes} minutes (at least {spec.minMinutes} counted), with preparation, an observation record, a reflection and a self-assessment.</p>
            {ritual.done && !rec.completedAt && evaluation.status === 'NEEDS_MORE_PRACTICE' && <p className="text-sm text-ember mt-2">You may attempt the ritual again to improve your result.</p>}
            {stagesDone && !rec.completedAt && (
              <Link to={`/ritual/${gate.id}`} className="inline-block mt-3 rounded-lg bg-gradient-to-b from-[#e0c383] to-ancient px-5 py-2 font-semibold text-void">
                {resume ? 'Resume the ritual' : ritual.done ? 'Attempt again' : 'Enter the ritual'}
              </Link>
            )}
            {!stagesDone && <p className="text-xs mt-2 text-muted">Opens after all {gate.days.length} stages.</p>}
            {rec.completedAt && <p className="text-ancient mt-2">Completed · title earned: {gate.titleReward}</p>}
          </div>
        </StaggerItem>
      </StaggerGroup>
    </div>
  )
}
