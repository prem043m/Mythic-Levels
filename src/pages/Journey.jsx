import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useGameStore } from '@/store/useGameStore'
import { ARCANA_ORDER } from '@/config/constants'
import { getArcana, gatesForArcana } from '@/data/catalog'
import { getGateStatus, getGateUnlockRequirement, GATE_STATUS_META, GATE_STATUS_ORDER } from '@/selectors/gateStatus'
import { ROUTES } from '@/config/routes'
import { ArcanaEmblem, GateEmblem } from '@/components/ProgressionIdentity'

function emblemStateFor(status) {
  if (status === 'current') return 'active'
  return status
}

function GateNode({ game, gate, index, activeFilter, onLockedClick }) {
  const status = getGateStatus(gate, game)
  const isDimmed = Boolean(activeFilter && activeFilter !== status)
  const label = `${gate.name}, Gate ${gate.gateNumber}, ${GATE_STATUS_META[status].label}`
  const emblemState = emblemStateFor(status)

  const content = (
    <>
      <div className="tree-gate-art h-14 w-14 shrink-0 rounded-xl overflow-hidden border border-white/10 bg-white/[0.03] grid place-items-center">
        <GateEmblem gate={gate} size="small" state={emblemState} />
      </div>
      <div className="min-w-0 flex-1">
        <span className="tree-node-name block">{gate.name}</span>
        <span className="tree-node-state inline-flex flex-wrap items-center gap-1.5 mt-1 font-mono tabular-nums text-[11px]">
          <span className="text-muted">{String(index + 1).padStart(2, '0')}</span>
          <span aria-hidden="true" className="text-muted/60">·</span>
          <span
            aria-hidden="true"
            className={
              status === 'mastered'
                ? 'text-amber-200'
                : status === 'completed'
                  ? 'text-cosmic'
                  : status === 'current'
                    ? 'text-amber-200'
                    : status === 'available'
                      ? 'text-ink'
                      : 'text-muted'
            }
          >
            {status === 'mastered' ? '◆' : status === 'completed' ? '✓' : status === 'current' ? '◉' : status === 'available' ? '○' : '🔒'}
          </span>
          <span>{status === 'current' ? 'You are here' : GATE_STATUS_META[status].label}</span>
        </span>
      </div>
    </>
  )

  return (
    <li className={`tree-gate tree-gate-${status} transition-opacity duration-200 ${isDimmed ? 'opacity-20' : 'opacity-100'}`}>
      {status === 'locked' ? (
        <div
          role="button"
          tabIndex={0}
          className="tree-node cursor-not-allowed"
          aria-disabled="true"
          title={`${gate.name} is locked until the previous Gate is complete.`}
          onClick={() => onLockedClick(gate)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onLockedClick(gate)
            }
          }}
        >
          {content}
        </div>
      ) : (
        <Link to={ROUTES.gate(gate.id)} className="tree-node" aria-label={label}>
          {content}
        </Link>
      )}

    </li>
  )
}

function ArcanaBranch({ game, arcanaId, activeFilter, onLockedClick }) {
  const arcana = getArcana(arcanaId)
  const gates = gatesForArcana(arcanaId)
  const completed = gates.filter((gate) => {
    const s = getGateStatus(gate, game)
    return s === 'completed' || s === 'mastered'
  }).length
  return (
    <section className={`tree-arcana tree-arcana-${arcanaId}`} aria-labelledby={`tree-${arcanaId}-heading`}>
      <header className="tree-arcana-header">
        <ArcanaEmblem arcana={arcana} size="small" state={game.player.currentArcana === arcanaId ? 'active' : 'available'} />
        <div>
          <p className="world-eyebrow">{arcana.roman} · Arcana</p>
          <h2 id={`tree-${arcanaId}-heading`}>{arcana.name}</h2>
          <p>{arcana.promise}</p>
        </div>
        <span className="tree-arcana-count font-mono tabular-nums">{completed} / {gates.length}</span>
      </header>
      <ol className="tree-gates" aria-label={`${arcana.name} Gates`}>
        {gates.map((gate, index) => (
          <GateNode
            key={gate.id}
            game={game}
            gate={gate}
            index={index}
            activeFilter={activeFilter}
            onLockedClick={onLockedClick}
          />
        ))}
      </ol>
      <Link to={ROUTES.realm(arcanaId)} className="tree-realm-link">Enter {arcana.name} <span>→</span></Link>
    </section>
  )
}

export default function Journey() {
  const game = useGameStore((state) => state.game)
  const navigate = useNavigate()
  const [activeFilter, setActiveFilter] = useState(null)
  const [lockedNotice, setLockedNotice] = useState(null)

  const counts = useMemo(() => {
    const res = { locked: 0, available: 0, current: 0, completed: 0, mastered: 0 }
    if (!game) return res
    for (const arcanaId of ARCANA_ORDER) {
      for (const gate of gatesForArcana(arcanaId)) {
        const s = getGateStatus(gate, game)
        res[s] = (res[s] || 0) + 1
      }
    }
    return res
  }, [game])

  if (!game) return null
  const current = game.player.currentArcana
  const currentGate = game.player.currentGate
  const activeGateId = `${current}-${String(currentGate).padStart(2, '0')}`

  const handleLockedClick = (gate) => {
    setLockedNotice(getGateUnlockRequirement(gate))
  }

  return (
    <div className="world-tree-page">
      <header className="tree-page-header">
        <div>
          <p className="world-eyebrow">The living progression map</p>
          <h1>The World Tree</h1>
          <p>Twenty-seven Gates arranged along the path from Beast to Human to Sage.</p>
        </div>
        <Link
          to={ROUTES.gate(activeGateId)}
          className="tree-position hover:border-amber-300/40 transition-colors"
          aria-label={`Current position: ${current} Gate ${currentGate}`}
        >
          <ArcanaEmblem arcanaId={current} size="tiny" state="active" />
          <span><small>Current position</small><strong>{current} · Gate {currentGate}</strong></span>
        </Link>
      </header>

      <div className="tree-legend flex flex-wrap items-center gap-2" role="toolbar" aria-label="Gate state legend">
        {GATE_STATUS_ORDER.map((status) => {
          const meta = GATE_STATUS_META[status]
          const count = counts[status] || 0
          const isSelected = activeFilter === status
          return (
            <button
              key={status}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setActiveFilter((prev) => (prev === status ? null : status))}
              onDoubleClick={status === 'current' ? () => navigate(ROUTES.gate(activeGateId)) : undefined}
              title={status === 'current' ? 'Click to highlight · Double-click to open Current Gate' : `Filter ${meta.label} Gates`}
              className={`legend-${status} inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs whitespace-nowrap shrink-0 transition-all ${
                isSelected
                  ? 'border-amber-300/70 bg-white/10 text-ink shadow-[0_0_12px_rgba(252,211,77,0.18)]'
                  : count === 0
                    ? 'border-white/10 bg-white/[0.02] text-muted opacity-60 hover:opacity-90'
                    : 'border-white/15 bg-white/[0.03] text-ink/90 hover:border-white/30'
              }`}
            >
              <i aria-hidden="true" />
              <span>{meta.label}</span>
              <span className="font-mono tabular-nums text-[11px] text-muted">({count})</span>
            </button>
          )
        })}
        {activeFilter && (
          <button
            type="button"
            onClick={() => setActiveFilter(null)}
            className="text-xs text-muted underline hover:text-ink ml-1"
          >
            Clear filter
          </button>
        )}
      </div>

      {activeFilter && counts[activeFilter] === 0 && (
        <p role="status" className="mt-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-muted">
          {GATE_STATUS_META[activeFilter].emptyMessage}
        </p>
      )}

      {lockedNotice && (
        <div role="status" className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-amber-300/30 bg-black/50 px-3 py-2 text-xs text-ink">
          <span>{lockedNotice}</span>
          <button type="button" onClick={() => setLockedNotice(null)} className="text-muted hover:text-ink">Dismiss</button>
        </div>
      )}

      <div className="world-tree-map">
        <div className="tree-origin-marker" aria-hidden="true"><span>ORIGIN</span><i /></div>
        <div className="tree-direction" aria-hidden="true"><span>BEAST</span><i /><span>HUMAN</span><i /><span>SAGE</span></div>
        {ARCANA_ORDER.map((id) => (
          <ArcanaBranch
            key={id}
            game={game}
            arcanaId={id}
            activeFilter={activeFilter}
            onLockedClick={handleLockedClick}
          />
        ))}
      </div>
      <p className="tree-footnote">Locked Gates reveal themselves when the preceding Gate is completed. Select an available Gate to enter its chamber.</p>
    </div>
  )
}
