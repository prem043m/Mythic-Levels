import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ARCANA_ORDER } from '@/config/constants'
import { ROUTES } from '@/config/routes'
import { gatesForArcana, getArcana, getGateByPosition } from '@/data/catalog'
import { useGameStore } from '@/store/useGameStore'
import { getGateMastery } from '@/services/progression/engine'
import { getGateStatus } from '@/selectors/gateStatus'
import { recommendNextPractice } from '@/services/progression/recommend'
import { levelFromXp } from '@/services/progression/xp'
import { selectToday } from '@/selectors/today'
import { todayKey } from '@/utils/dates'
import { getLastDisplayedProgress, setLastDisplayedProgress } from '@/utils/dashboardSession'
import { WorldHeader } from '@/components/WorldHeader'
import { TodayCard } from '@/components/TodayCard'
import { ProgressStrip } from '@/components/ProgressStrip'
import WorldTree from '@/components/WorldTree'
import {
  ArcanaOverview, DailyQuestPreview, MilestonePanel,
} from '@/components/WorldChamber'

function RevealSection({ children, className = '', prefersReduced = false }) {
  if (prefersReduced || typeof IntersectionObserver === 'undefined') {
    return <div className={className}>{children}</div>
  }
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  )
}

export default function Dashboard() {
  const storeState = useGameStore()
  const { game, load, lastCompletion, consumeCompletion } = storeState

  const prefersReduced = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false

  // All hooks must be unconditional and declared before any early return
  const [completion] = useState(() => lastCompletion)
  const [initialProgress] = useState(() => (lastCompletion ? getLastDisplayedProgress() : null))
  const [isAtmosphereShifting, setIsAtmosphereShifting] = useState(() => Boolean(lastCompletion && !prefersReduced))

  useEffect(() => {
    if (completion) {
      consumeCompletion?.()
      if (!prefersReduced) {
        const t = setTimeout(() => setIsAtmosphereShifting(false), 400)
        return () => clearTimeout(t)
      }
    }
  }, [])

  const player = game?.player
  const gate = player ? getGateByPosition(player.currentArcana, player.currentGate) : null
  const recommendation = game ? recommendNextPractice(game) : null
  const mastery = gate && game ? getGateMastery(game, gate.id).mastery : 0
  const level = player ? levelFromXp(player.xp) : { level: 1 }
  const today = game ? selectToday(storeState, todayKey()) : null
  const arcanaId = today?.gate?.arcanaId || gate?.arcana || player?.currentArcana || 'beast'
  const currentGateId = player ? `${player.currentArcana}-${String(player.currentGate).padStart(2, '0')}` : 'beast-01'
  const treeProgress = game
    ? ARCANA_ORDER.reduce((acc, id) => {
        const gates = gatesForArcana(id).map((g) => {
          const rec = game.progress.gates[g.id]
          const gm = getGateMastery(game, g.id).mastery
          const status = getGateStatus(g, game)
          return {
            id: g.id,
            name: g.name,
            status,
            completed: status === 'completed' || status === 'mastered',
            active: status === 'current',
            unlocked: status !== 'locked',
            mastery: gm,
          }
        })
        acc[id] = { done: gates.filter((g) => g.completed).length, total: gates.length, gates }
        return acc
      }, {})
    : undefined

  useEffect(() => {
    if (today?.progress) {
      setLastDisplayedProgress(today.progress)
    }
  }, [today?.progress])

  return (
    <div
      className={`world-chamber-page arcana-atmosphere arcana-${arcanaId} ${isAtmosphereShifting ? 'atmosphere-shift' : ''}`}
      data-arcana={arcanaId}
      data-testid="arcana-atmosphere"
    >
      <div className="arcana-ambient-backdrop" aria-hidden="true" />
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="completion-announcement"
      >
        {completion?.text || ''}
      </div>

      <main id="main-content" className="space-y-6">
        {/* Seamless Full-Bleed Hero Canvas: Divine Yggdrasil Tree + Floating Glass Dock */}
        <section
          aria-label="The World Chamber Hero"
          className="relative -mx-4 sm:-mx-8 -mt-8 px-4 sm:px-8 pt-6 pb-8 overflow-visible"
        >
          {/* Soft edge fade dissolving hero seamlessly into obsidian canvas */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -z-0"
            style={{
              background:
                'radial-gradient(ellipse 72% 48% at 50% 34%, rgba(235, 208, 138, 0.08), transparent 72%), linear-gradient(to bottom, transparent 0%, transparent 72%, rgba(7, 7, 12, 0.68) 92%, var(--aura-base, #07070c) 100%)',
            }}
          />

          <header
            className="relative z-10 text-center mb-1"
            style={{ textShadow: '0 2px 24px rgba(0, 0, 0, 0.85)' }}
          >
            <p className="world-eyebrow m-0">The chamber is open · Level {level.level}</p>
            <h1 className="font-display text-2xl sm:text-3xl lg:text-4xl tracking-wider text-ink uppercase mt-1">
              The World Chamber
            </h1>
            <p className="text-xs sm:text-sm text-muted max-w-xl mx-auto mt-1">
              {gate ? `Seeker ${player?.name || 'Seeker'}, the ${gate.name.replace(/^the\s+/i, '')} waits within ${getArcana(player?.currentArcana)?.name || 'The Beast'}.` : `Seeker ${player?.name || 'Seeker'}, your path through the World is ready to unfold.`}
            </p>
            {game?.profile?.oath && (
              <p className="text-[11px] italic text-amber-200/80 max-w-lg mx-auto mt-1.5">
                Oath: “{game.profile.oath}”
              </p>
            )}
          </header>

          <div className="relative z-10 w-full max-w-[1280px] mx-auto">
            <WorldTree
              progress={treeProgress}
              activeArcana={player?.currentArcana || 'beast'}
              showArcanaStrip={false}
              svgClassName="w-full h-auto max-h-[76vh] block select-none mx-auto overflow-visible"
            />
          </div>

          <div className="chamber-today-wrap relative z-10 max-w-3xl mx-auto -mt-4 space-y-3">
            <TodayCard viewModel={today} onRetry={() => load()} variant="floating" />
            {today?.progress && (
              <ProgressStrip
                progress={today.progress}
                initialProgress={initialProgress}
              />
            )}
          </div>
        </section>

        {gate && <WorldHeader gate={gate} headingLevel={3} />}

        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="text-xs font-mono tabular-nums text-muted">
            {treeProgress ? Object.values(treeProgress).reduce((s, a) => s + a.done, 0) : 0} / 27 Gates traversed
          </span>
          <Link to={ROUTES.journey} className="text-xs font-display tracking-wider uppercase text-[var(--atmosphere-accent)] hover:text-ink transition-colors">
            View complete tree →
          </Link>
        </div>

        {game && (
          <>
            <RevealSection prefersReduced={prefersReduced} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <div className="lg:col-span-7 min-w-0 flex">
                <DailyQuestPreview game={game} recommendation={recommendation} />
              </div>
              <div className="lg:col-span-5 min-w-0 flex">
                <MilestonePanel game={game} gate={gate} mastery={mastery} recommendation={recommendation} />
              </div>
            </RevealSection>

            <RevealSection prefersReduced={prefersReduced}>
              <ArcanaOverview game={game} />
            </RevealSection>
          </>
        )}
      </main>
    </div>
  )
}
