import { useMemo } from 'react'
import { useGameStore } from '@/store/useGameStore'
import { ARCANA_ORDER } from '@/config/constants'
import { gatesForArcana } from '@/data/catalog'
import { getGateMastery } from '@/services/progression/engine'
import { getGateStatus } from '@/selectors/gateStatus'
import WorldTree from '@/components/WorldTree'

export default function AmbientTreeBackdrop({ intensity = 'subtle', game: gameProp = null }) {
  const storeGame = useGameStore((s) => s.game)
  const game = gameProp || storeGame

  const treeProgress = useMemo(() => {
    const currentGateId = `${game?.player?.currentArcana || 'beast'}-${String(game?.player?.currentGate || 1).padStart(2, '0')}`
    return ARCANA_ORDER.reduce((acc, id) => {
      const gates = gatesForArcana(id).map((g) => {
        const rec = game?.progress?.gates?.[g.id]
        const { mastery } = game ? getGateMastery(game, g.id) : { mastery: 0 }
        const status = game ? getGateStatus(g, game) : 'locked'
        return {
          id: g.id,
          name: g.name,
          status,
          completed: Boolean(rec?.completedAt),
          active: g.id === currentGateId,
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
  }, [game])

  if (intensity === 'off') return null

  const isVivid = intensity === 'vivid'
  const opacityClass = isVivid ? 'opacity-[0.38]' : 'opacity-[0.18]'
  const glowStyle = isVivid
    ? {
        background:
          'radial-gradient(circle at 50% 35%, rgba(212,168,75,0.44), rgba(20,184,166,0.24) 48%, rgba(99,102,241,0.18) 78%, transparent 100%)',
      }
    : {
        background:
          'radial-gradient(circle at 50% 35%, rgba(212,168,75,0.34), rgba(20,184,166,0.18) 48%, rgba(99,102,241,0.16) 78%, transparent 100%)',
      }

  return (
    <div
      className="fixed inset-0 z-0 flex items-center justify-center pointer-events-none overflow-hidden select-none"
      aria-hidden="true"
    >
      <div
        className={`absolute -top-20 left-1/2 -translate-x-1/2 h-[580px] w-[860px] rounded-full blur-3xl ${
          isVivid ? 'opacity-45' : 'opacity-35'
        }`}
        style={glowStyle}
      />
      <div
        className={`w-[min(1200px,95vw)] h-[92vh] flex items-center justify-center scale-[1.15] sm:scale-[1.25] ${opacityClass} transition-opacity duration-300`}
      >
        <WorldTree
          progress={treeProgress}
          activeArcana={game?.player?.currentArcana || 'beast'}
          showArcanaStrip={false}
          hideLabels
          svgClassName="w-full h-full max-h-[92vh] object-contain block select-none"
        />
      </div>
    </div>
  )
}
