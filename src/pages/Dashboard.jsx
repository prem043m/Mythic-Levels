import { getGateByPosition } from '@/data/catalog'
import { useGameStore } from '@/store/useGameStore'
import { getGateMastery } from '@/services/progression/engine'
import { recommendNextPractice } from '@/services/progression/recommend'
import { levelFromXp } from '@/services/progression/xp'
import { selectToday } from '@/selectors/today'
import { todayKey } from '@/utils/dates'
import { WorldHeader } from '@/components/WorldHeader'
import { TodayCard } from '@/components/TodayCard'
import { ProgressStrip } from '@/components/ProgressStrip'
import {
  ArcanaOverview, DailyQuestPreview, MilestonePanel, WorldTreePreview,
} from '@/components/WorldChamber'

export default function Dashboard() {
  const storeState = useGameStore()
  const { game, load } = storeState
  if (!game) return null

  const { player } = game
  const gate = getGateByPosition(player.currentArcana, player.currentGate)
  const recommendation = recommendNextPractice(game)
  const mastery = gate ? getGateMastery(game, gate.id).mastery : 0
  const level = levelFromXp(player.xp)
  const today = selectToday(storeState, todayKey())
  const arcanaId = today?.gate?.arcanaId || gate?.arcana || player.currentArcana || 'beast'

  return (
    <div
      className={`world-chamber-page arcana-atmosphere arcana-${arcanaId}`}
      data-arcana={arcanaId}
      data-testid="arcana-atmosphere"
    >
      <div className="arcana-ambient-backdrop" aria-hidden="true" />
      <section className="chamber-introduction">
        <div className="introduction-mark" aria-hidden="true">✦</div>
        <p className="world-eyebrow">The chamber is open · Level {level.level}</p>
        <h1>The World Chamber</h1>
        <p className="introduction-copy">
          {gate ? `Seeker ${player.name}, the ${gate.name} waits within ${player.currentArcana}. Your next step is already before you.` : `Seeker ${player.name}, your path through the World is ready to unfold.`}
        </p>
      </section>

      {gate && <WorldHeader gate={gate} className="mb-6" />}

      <div className="chamber-today-wrap mb-6 flex flex-col gap-4">
        <TodayCard viewModel={today} onRetry={() => load()} />
        {today.progress && (
          <ProgressStrip progress={today.progress} />
        )}
      </div>

      <ArcanaOverview game={game} />
      <WorldTreePreview game={game} />

      <div className="chamber-lower-grid">
        <DailyQuestPreview game={game} recommendation={recommendation} />
      </div>

      <MilestonePanel game={game} gate={gate} mastery={mastery} recommendation={recommendation} />
    </div>
  )
}
