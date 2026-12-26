import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ARCANA_ORDER, ATTRIBUTES } from '@/config/constants'
import { getArcana, gatesForArcana } from '@/data/catalog'
import { Bar, Ring, Btn } from '@/components/ui'
import { generateDailyPlan } from '@/services/quests/dailyPlan'
import { getGateMastery } from '@/services/progression/engine'
import { useGameStore } from '@/store/useGameStore'
import { ROUTES } from '@/config/routes'
import { ArcanaEmblem, GateEmblem } from '@/components/ProgressionIdentity'
import WorldTree from '@/components/WorldTree'

const arcanaThemes = {
  beast: 'ember',
  human: 'jade',
  sage: 'celestial',
}

function completionCount(game, gates) {
  return gates.filter((gate) => game.progress.gates[gate.id]?.completedAt).length
}

export function ArcanaOverview({ game }) {
  return (
    <section className="chamber-section arcana-overview" aria-labelledby="arcana-heading">
      <div className="chamber-section-heading">
        <div className="min-w-0">
          <p className="world-eyebrow">The three paths</p>
          <h2 id="arcana-heading">Choose the current that calls you</h2>
        </div>
        <span className="chamber-coordinate whitespace-nowrap shrink-0">I · II · III</span>
      </div>
      <div className="arcana-sanctums grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        {ARCANA_ORDER.map((id, index) => {
          const arcana = getArcana(id)
          const gates = gatesForArcana(id)
          const complete = completionCount(game, gates)
          const current = game.player.currentArcana === id
          return (
            <motion.article
              key={id}
              className={`arcana-sanctum spotlight-card arcana-${id} ${current ? 'is-current' : ''} flex flex-col h-full min-w-0`}
              whileHover={{ y: -4 }}
              transition={{ duration: 0.2 }}
            >
              <Link to={ROUTES.realm(id)} className="arcana-sanctum-link flex flex-col flex-1">
                <ArcanaEmblem arcana={arcana} size="large" state={current ? 'active' : 'available'} />
                <div className="flex items-center justify-between gap-2 mt-1">
                  <p className="world-eyebrow m-0">Arcana {arcana.roman} · {arcanaThemes[id]}</p>
                  <span className="arcana-status font-mono tabular-nums">{current ? 'Current path' : `${complete} / ${gates.length}`}</span>
                </div>
                <h3>{arcana.name}</h3>
                <p className="arcana-promise">{arcana.promise}</p>
                <p className="arcana-lore">{arcana.lore}</p>
                <span className="arcana-enter mt-auto pt-4">{current ? 'Continue this path' : 'Enter this realm'} <span>→</span></span>
              </Link>
              <div className="arcana-sanctum-progress mt-3">
                <span className="font-mono tabular-nums">{complete} / {gates.length} gates traversed</span>
                <Bar value={complete / gates.length} label={`${arcana.name} progress`} />
              </div>
            </motion.article>
          )
        })}
      </div>
    </section>
  )
}

const TREE_BRANCHES = [
  { id: 'beast', roman: 'I', label: 'Beast', color: '#f59e0b', x: 65, y: 152 },
  { id: 'human', roman: 'II', label: 'Human', color: '#14b8a6', x: 180, y: 164 },
  { id: 'sage', roman: 'III', label: 'Sage', color: '#8b5cf6', x: 295, y: 152 },
]

export function WorldTreePreview({ game }) {
  const completed = Object.values(game.progress.gates).filter((record) => record.completedAt).length
  const currentGateId = `${game.player.currentArcana}-${String(game.player.currentGate).padStart(2, '0')}`
  const progress = ARCANA_ORDER.reduce((acc, id) => {
    const gates = gatesForArcana(id).map((g) => {
      const rec = game.progress.gates[g.id]
      const { mastery } = getGateMastery(game, g.id)
      return {
        id: g.id,
        name: g.name,
        completed: Boolean(rec?.completedAt),
        active: g.id === currentGateId,
        unlocked: Boolean(rec?.unlocked),
        mastery,
      }
    })
    acc[id] = {
      done: gates.filter((g) => g.completed).length,
      total: gates.length,
      gates,
    }
    return acc
  }, {})

  return (
    <section className="world-tree-preview chamber-section" aria-labelledby="tree-preview-heading">
      <div className="tree-preview-copy min-w-0">
        <p className="world-eyebrow">A living map of becoming</p>
        <h2 id="tree-preview-heading">The World Tree</h2>
        <p>Every practice becomes a root, every Gate a branch. <span className="font-mono tabular-nums text-ink">{completed} / 27</span> Gates traversed.</p>
        <Link to={ROUTES.journey} className="mythic-button mythic-button-outline inline-flex items-center gap-2">
          View the complete tree <span aria-hidden="true">→</span>
        </Link>
      </div>
      <div className="min-w-0 w-full" aria-label={`${completed} of 27 Gates completed`}>
        <WorldTree progress={progress} activeArcana={game.player.currentArcana} />
      </div>
    </section>
  )
}

export function CurrentJourneyPanel({ gate, mastery, recommendation }) {
  if (!gate) {
    return (
      <section className="journey-panel chamber-section">
        <p className="world-eyebrow">Current journey</p>
        <h2>Your path is ready to begin</h2>
        <p className="muted-copy">Enter the World Tree to discover the first Gate.</p>
        <Link to={ROUTES.journey} className="mythic-button">Open the World Tree <span>→</span></Link>
      </section>
    )
  }
  const activityRoute = recommendation.kind === 'ritual' ? ROUTES.ritual(gate.id) : ROUTES.gate(gate.id)
  return (
    <section className={`journey-panel chamber-section arcana-${gate.arcana}`} aria-labelledby="journey-heading">
      <div className="chamber-section-heading">
        <div><p className="world-eyebrow">Your current journey</p><h2 id="journey-heading">{gate.name}</h2></div>
        <span className="gate-index">Gate {gate.gateNumber}</span>
      </div>
      <div className="journey-identity"><GateEmblem gate={gate} size="small" state="active" /><span>{getArcana(gate.arcana)?.name} · Stage {recommendation.stageDay || 'Ritual'}</span></div>
      <p className="journey-description">{gate.description || gate.lore}</p>
      <div className="journey-progress-row"><span>Gate mastery</span><strong>{Math.round(mastery * 100)}%</strong></div>
      <Bar value={mastery} label="Current gate mastery" />
      <div className="journey-next"><span>Next valid activity</span><strong>{recommendation.title}</strong><small>{recommendation.reason}</small></div>
      <Link to={activityRoute} className="mythic-button">Continue journey <span>→</span></Link>
    </section>
  )
}

export function DailyQuestPreview({ game, recommendation }) {
  const plan = generateDailyPlan(game)
  const record = game.progress.gates[recommendation.gateId] || { days: {} }
  const slots = plan ? Object.entries(plan).filter(([key, value]) => key !== 'dateKey' && value) : []
  const [checkedSlots, setCheckedSlots] = useState({})
  const [pulseSlot, setPulseSlot] = useState(null)

  const isSlotDone = (slot, quest) => {
    if (quest.kind === 'main') return Boolean(record.days[recommendation.stageDay]?.completedAt) || Boolean(checkedSlots[slot])
    return Boolean(checkedSlots[slot])
  }

  const completed = slots.filter(([slot, quest]) => isSlotDone(slot, quest)).length

  const toggleSlot = (slot, quest) => {
    const next = !isSlotDone(slot, quest)
    setCheckedSlots((prev) => ({ ...prev, [slot]: next }))
    if (next) {
      setPulseSlot(slot)
      setTimeout(() => setPulseSlot(null), 1400)
    }
  }

  const slotRoute = (quest) => {
    if (quest.kind === 'main' && recommendation.gateId) return ROUTES.gate(recommendation.gateId)
    if (quest.kind === 'ritual' && recommendation.gateId) return ROUTES.ritual(recommendation.gateId)
    if (quest.kind === 'reflection') return '/journal'
    return ROUTES.quests
  }
  const progressPct = slots.length ? Math.round((completed / slots.length) * 100) : 0

  return (
    <section className="quest-panel chamber-section rounded-2xl w-full flex flex-col justify-between p-5" aria-labelledby="quest-heading">
      <div>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="world-eyebrow m-0">Today’s practice</p>
            <h2 id="quest-heading" className="font-display text-xl text-ink mt-0.5">The daily observance</h2>
          </div>
          <span className="quest-rune text-ancient" aria-hidden="true">◇</span>
        </div>

        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted">
            <span><strong className="font-mono tabular-nums text-ink">{completed} / {slots.length}</strong> prepared practices complete</span>
            <span className="font-mono tabular-nums">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${progressPct}%`, backgroundColor: 'var(--aura-accent, #d4a84b)' }}
            />
          </div>
        </div>

        <div className="mt-4 divide-y divide-white/8">
          {slots.map(([slot, quest]) => {
            const isDone = isSlotDone(slot, quest)
            const mins = quest.kind === 'main' && recommendation?.estimatedMinutes
              ? recommendation.estimatedMinutes
              : quest.minutes
            return (
              <div
                key={slot}
                className="flex items-start justify-between gap-4 py-3.5 first:pt-2 last:pb-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-amber-200/80">
                      {slot}
                    </span>
                    {pulseSlot === slot && (
                      <motion.span
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: -2 }}
                        exit={{ opacity: 0 }}
                        className="text-[11px] text-amber-200 font-semibold font-mono"
                      >
                        +XP
                      </motion.span>
                    )}
                  </div>
                  <Link
                    to={slotRoute(quest)}
                    className="mt-1 inline-flex items-center gap-1.5 font-display text-sm text-ink hover:text-amber-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50 rounded"
                  >
                    <GateEmblem gateId={recommendation.gateId} size="tiny" state={isDone ? 'completed' : 'active'} />
                    <span className={isDone ? 'line-through opacity-70' : ''}>{quest.title}</span>
                  </Link>
                  <p className="mt-1 text-xs text-muted leading-relaxed">
                    {quest.task}
                  </p>
                </div>

                <div className="shrink-0 flex items-center gap-2.5 pt-0.5">
                  <span className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 font-mono tabular-nums text-[11px] text-muted">
                    {mins}m
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleSlot(slot, quest)}
                    aria-label={`Mark ${slot} practice ${isDone ? 'incomplete' : 'complete'}`}
                    aria-pressed={isDone}
                    className={`inline-grid place-items-center w-6 h-6 rounded-md border text-xs transition-colors shrink-0 ${
                      isDone
                        ? 'border-cosmic/60 bg-cosmic/20 text-cosmic'
                        : 'border-white/20 text-transparent hover:border-amber-300/50'
                    }`}
                  >
                    ✓
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="pt-3 border-t border-white/8">
        <Link to={ROUTES.quests} className="text-link">Shape today’s practice <span>→</span></Link>
      </div>
    </section>
  )
}

export function MilestonePanel({ game, gate, mastery, recommendation }) {
  const addReflection = useGameStore((s) => s.addReflection)
  const [note, setNote] = useState('')
  const [savedMsg, setSavedMsg] = useState(null)

  const masteryPct = Math.round((mastery || 0) * 100)
  const remainingPct = Math.max(0, 100 - masteryPct)
  const next = recommendation.kind === 'next-gate'
    ? 'The next Gate awaits'
    : recommendation.kind === 'ritual'
      ? 'Complete the final ritual'
      : `${masteryPct}% mastered · ${remainingPct}% remaining`
  const detail = gate ? `${gate.name} · ${getArcana(gate.arcana)?.name}` : 'Return to the World Tree'

  const lowestAttrs = game?.player?.attributes
    ? [...ATTRIBUTES.slice(0, 6)]
        .sort((a, b) => (game.player.attributes[a.id] || 0) - (game.player.attributes[b.id] || 0))
        .slice(0, 2)
        .map((a) => `${a.label}: ${game.player.attributes[a.id] || 0}`)
        .join(' · ')
    : null

  const logObservation = (e) => {
    e.preventDefault()
    const trimmed = note.trim()
    if (trimmed.length < 4 || !addReflection) return
    const res = addReflection({ text: trimmed, gateId: gate?.id || null })
    if (res?.ok !== false) {
      setNote('')
      setSavedMsg('Logged to Chronicle ✓')
      setTimeout(() => setSavedMsg(null), 2500)
    }
  }

  return (
    <div className="w-full flex flex-col gap-5 h-full">
      <section className="chamber-section p-5 flex items-center gap-4 min-w-0 rounded-2xl" aria-label="Gate mastery">
        <Ring value={mastery} size={82} label={`Gate mastery ${masteryPct}%`}>
          <span className="font-mono tabular-nums text-sm font-semibold text-ink">{masteryPct}%</span>
        </Ring>
        <div className="min-w-0 space-y-1">
          <p className="world-eyebrow m-0">Gate Mastery</p>
          <strong className="block font-display text-sm text-ink">{next}</strong>
          <small className="block text-xs text-muted">{detail}</small>
          {lowestAttrs && (
            <p className="text-[11px] text-muted pt-0.5">Focus area: <span className="font-mono tabular-nums text-ink/80">{lowestAttrs}</span></p>
          )}
        </div>
      </section>

      <section className="chamber-section p-5 space-y-3 min-w-0 rounded-2xl flex-1 flex flex-col justify-between" aria-label="Quick chronicle">
        <div className="flex items-center justify-between gap-2">
          <p className="world-eyebrow m-0">Quick Chronicle</p>
          <Link to="/journal" className="text-[11px] text-cosmic underline">View Chronicle →</Link>
        </div>
        <form onSubmit={logObservation} className="space-y-3 flex-1 flex flex-col justify-between">
          <textarea
            aria-label="Log an observed craving or thought"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Log one observed pull or thought right now…"
            className="w-full rounded-lg bg-obsidian-2/90 border border-white/10 p-2.5 text-xs text-ink placeholder:text-muted/70 focus:outline-none focus:border-cosmic/60 transition-colors"
          />
          <div className="space-y-1.5">
            <Btn type="submit" variant="ghost" disabled={note.trim().length < 4} className="w-full text-xs px-3 py-2 min-h-[40px]">
              Log observation
            </Btn>
            {savedMsg && <p role="status" className="text-center text-xs text-cosmic">{savedMsg}</p>}
          </div>
        </form>
      </section>
    </div>
  )
}

export const ArcanaWorldMap = ArcanaOverview
export const CurrentPathPanel = CurrentJourneyPanel
export const DailyQuestPanel = DailyQuestPreview
