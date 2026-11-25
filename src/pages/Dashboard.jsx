import { useState, useEffect } from 'react'
import { getGateByPosition } from '@/data/catalog'
import { useGameStore } from '@/store/useGameStore'
import { getGateMastery } from '@/services/progression/engine'
import { recommendNextPractice } from '@/services/progression/recommend'
import { levelFromXp } from '@/services/progression/xp'
import { selectToday } from '@/selectors/today'
import { todayKey } from '@/utils/dates'
import { getLastDisplayedProgress, setLastDisplayedProgress } from '@/utils/dashboardSession'
import { WorldHeader } from '@/components/WorldHeader'
import { TodayCard } from '@/components/TodayCard'
import { ProgressStrip } from '@/components/ProgressStrip'
import {
  ArcanaOverview, DailyQuestPreview, MilestonePanel, WorldTreePreview,
} from '@/components/WorldChamber'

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
      <header className="chamber-introduction">
        <div className="introduction-mark" aria-hidden="true">✦</div>
        <p className="world-eyebrow">The chamber is open · Level {level.level}</p>
        <h1>The World Chamber</h1>
        <p className="introduction-copy">
          {gate ? `Seeker ${player?.name || 'Seeker'}, the ${gate.name} waits within ${player?.currentArcana || 'the Arcana'}. Your next step is already before you.` : `Seeker ${player?.name || 'Seeker'}, your path through the World is ready to unfold.`}
        </p>
      </header>

      <main id="main-content">
        <div className="chamber-today-wrap mb-6 flex flex-col gap-4">
          <TodayCard viewModel={today} onRetry={() => load()} />
          {today?.progress && (
            <ProgressStrip
              progress={today.progress}
              initialProgress={initialProgress}
            />
          )}
        </div>

        {gate && <WorldHeader gate={gate} headingLevel={3} className="mb-6" />}

        {game && (
          <>
            <ArcanaOverview game={game} />
            <WorldTreePreview game={game} />

            <div className="chamber-lower-grid">
              <DailyQuestPreview game={game} recommendation={recommendation} />
            </div>

            <MilestonePanel game={game} gate={gate} mastery={mastery} recommendation={recommendation} />
          </>
        )}
      </main>
    </div>
  )
}
