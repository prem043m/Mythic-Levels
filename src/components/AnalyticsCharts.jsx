import { useState } from 'react'
import { gatesForArcana } from '@/data/catalog'
import { getGateStatus, getGateUnlockRequirement } from '@/selectors/gateStatus'
import { ROUTES } from '@/config/routes'

export function FocusSparkline({ events = [], practiceMinutes = 0 }) {
  const recentDurations = events
    .filter((e) => typeof e?.durationMinutes === 'number' && e.durationMinutes > 0)
    .slice(0, 8)
    .reverse()
    .map((e) => e.durationMinutes)

  const points = recentDurations.length >= 2
    ? recentDurations
    : practiceMinutes > 0
      ? [Math.round(practiceMinutes * 0.15), Math.round(practiceMinutes * 0.25), Math.round(practiceMinutes * 0.2), Math.round(practiceMinutes * 0.4)]
      : [4, 6, 5, 8]

  const max = Math.max(...points, 1)
  const w = 120
  const h = 28
  const coords = points.map((val, idx) => {
    const x = points.length === 1 ? w / 2 : (idx / (points.length - 1)) * (w - 8) + 4
    const y = h - 4 - (val / max) * (h - 10)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const linePath = `M ${coords.join(' L ')}`
  const areaPath = `${linePath} L ${(w - 4).toFixed(1)},${h - 2} L 4,${h - 2} Z`

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-7 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id="focus-spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--aura-accent, #d4a84b)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--aura-accent, #d4a84b)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill="url(#focus-spark-fill)" />
      <path
        d={linePath}
        fill="none"
        stroke="var(--aura-accent, #d4a84b)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function StreakMilestonePath({ current = 0, target = 7 }) {
  const steps = Array.from({ length: target }, (_, i) => i < current)
  return (
    <div className="mt-2 flex items-center gap-1" aria-label={`Streak progress ${Math.min(current, target)} of ${target} days`}>
      {steps.map((lit, idx) => (
        <div key={idx} className="flex items-center flex-1 last:flex-none">
          <span
            className={`inline-block h-2 w-2 rounded-full transition-colors ${
              lit
                ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.65)]'
                : 'border border-white/25 bg-white/[0.04]'
            }`}
          />
          {idx < steps.length - 1 && (
            <span
              className={`h-[1px] flex-1 mx-0.5 ${
                lit && steps[idx + 1] ? 'bg-amber-300/60' : 'bg-white/15'
              }`}
            />
          )}
        </div>
      ))}
    </div>
  )
}

export function AttributeRadarChart({ attributes = [], values = {} }) {
  const [hoveredId, setHoveredId] = useState(null)
  const size = 280
  const cx = size / 2
  const cy = size / 2
  const radius = 92
  const count = attributes.length || 9

  const angleFor = (index) => ((Math.PI * 2 * index) / count) - Math.PI / 2
  const pointAt = (index, ratio) => {
    const a = angleFor(index)
    return {
      x: cx + Math.cos(a) * radius * ratio,
      y: cy + Math.sin(a) * radius * ratio,
    }
  }

  const rings = [0.25, 0.5, 0.75, 1]
  const highestStat = Math.max(0, ...attributes.map((a) => Number(values?.[a.id]) || 0))
  const scaleMax = Math.min(100, Math.max(50, Math.ceil((highestStat + 10) / 10) * 10))
  const dataPoints = attributes.map((attr, idx) => {
    const val = Math.min(100, Math.max(0, Number(values?.[attr.id]) || 0))
    const ratio = Math.min(1, Math.max(0.08, val / scaleMax))
    return { ...attr, val, ...pointAt(idx, ratio), idx }
  })
  const polygonPoints = dataPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const hovered = dataPoints.find((p) => p.id === hoveredId)

  return (
    <div className="relative flex flex-col items-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full max-w-[300px] h-auto overflow-visible select-none"
        role="img"
        aria-label="9-axis attribute radar chart"
      >
        {/* Concentric rings */}
        {rings.map((r) => {
          const pts = attributes.map((_, i) => {
            const p = pointAt(i, r)
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`
          }).join(' ')
          return (
            <polygon
              key={r}
              points={pts}
              fill="none"
              stroke={r === 0.5 ? 'rgba(212, 168, 75, 0.22)' : 'rgba(255, 255, 255, 0.08)'}
              strokeDasharray={r === 0.5 ? '3 3' : undefined}
              strokeWidth="1"
            />
          )
        })}

        {/* Axis spokes & labels */}
        {attributes.map((attr, idx) => {
          const outer = pointAt(idx, 1)
          const labelPt = pointAt(idx, 1.24)
          const shortLabel = attr.label === 'Emotional Balance' ? 'Balance' : attr.label === 'Communication' ? 'Comm.' : attr.label
          return (
            <g key={attr.id}>
              <line
                x1={cx}
                y1={cy}
                x2={outer.x}
                y2={outer.y}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1"
              />
              <text
                x={labelPt.x}
                y={labelPt.y}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-muted text-[9px] font-mono"
              >
                {shortLabel}
              </text>
            </g>
          )
        })}

        {/* Glowing polygon */}
        <polygon
          points={polygonPoints}
          fill="var(--aura-accent, #d4a84b)"
          fillOpacity="0.22"
          stroke="var(--aura-accent, #d4a84b)"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Interactive vertices */}
        {dataPoints.map((pt) => (
          <circle
            key={pt.id}
            cx={pt.x}
            cy={pt.y}
            r={hoveredId === pt.id ? 5 : 3.5}
            fill="var(--aura-accent, #d4a84b)"
            stroke="#09080c"
            strokeWidth="1.5"
            className="cursor-pointer transition-all"
            onMouseEnter={() => setHoveredId(pt.id)}
            onMouseLeave={() => setHoveredId(null)}
          >
            <title>{`${pt.label}: ${pt.val}/100`}</title>
          </circle>
        ))}
      </svg>

      <p className="mt-1 min-h-[18px] font-mono tabular-nums text-xs text-muted">
        {hovered ? (
          <span className="text-amber-200">{hovered.label}: {hovered.val} / 100</span>
        ) : (
          <span>Hover a vertex · outer ring = {scaleMax}/100</span>
        )}
      </p>
    </div>
  )
}

export function AttributeBulletBar({ label, value = 0 }) {
  const clamped = Math.min(100, Math.max(0, Number(value) || 0))
  const nextTarget = clamped < 25 ? 25 : clamped < 50 ? 50 : clamped < 75 ? 75 : 100

  return (
    <div className="relative h-2 w-full rounded-full bg-white/10 overflow-hidden" aria-label={`${label} ${clamped} of 100`}>
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{
          width: `${clamped}%`,
          backgroundColor: 'var(--aura-accent, #d4a84b)',
        }}
      />
      <span
        aria-hidden="true"
        title={`Next tier target: ${nextTarget}`}
        className="absolute top-0 bottom-0 w-[2px] bg-white/60"
        style={{ left: `${nextTarget}%` }}
      />
    </div>
  )
}

export function ResourceLollipopChart({ resources = [], player = {} }) {
  const items = resources
    .map((r) => ({ ...r, val: Number(player?.[r.key]) || 0 }))
    .sort((a, b) => b.val - a.val)
  const maxVal = Math.max(...items.map((i) => i.val), 100)

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const pct = Math.min(100, Math.max(2, Math.round((item.val / maxVal) * 100)))
        return (
          <div key={item.key} className="flex items-center gap-3 min-w-0">
            <div className="w-32 sm:w-36 shrink-0 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-semibold" style={{ color: item.color }}>
                  {item.abbr}
                </span>
                <span className="text-xs text-muted truncate">{item.name}</span>
              </div>
            </div>
            <div className="relative flex-1 h-5 flex items-center min-w-0">
              <div className="w-full h-[2px] bg-white/10 rounded-full" />
              <div
                className="absolute left-0 h-[3px] rounded-full transition-all duration-300"
                style={{ width: `${pct}%`, backgroundColor: item.color }}
              />
              <span
                className="absolute -translate-x-1/2 h-3 w-3 rounded-full border border-[#09080c] transition-all duration-300"
                style={{
                  left: `${pct}%`,
                  backgroundColor: item.color,
                  boxShadow: `0 0 10px ${item.color}`,
                }}
              />
            </div>
            <span className="w-10 text-right font-mono tabular-nums text-sm font-semibold text-ink shrink-0">
              {item.val}
            </span>
          </div>
        )
      })}
    </div>
  )
}

const ARCANA_ROWS = [
  { id: 'beast', label: 'Beast', color: '#f59e0b' },
  { id: 'human', label: 'Human', color: '#14b8a6' },
  { id: 'sage', label: 'Sage', color: '#a78bfa' },
]

export function GateWaffleGrid({ game }) {
  const [lockedHint, setLockedHint] = useState(null)

  return (
    <div className="space-y-3">
      <div className="space-y-2.5">
        {ARCANA_ROWS.map((arcana) => {
          const gates = gatesForArcana(arcana.id)
          return (
            <div key={arcana.id} className="flex items-center gap-3 min-w-0">
              <span className="w-14 shrink-0 font-mono text-[11px] uppercase tracking-wider text-muted">
                {arcana.label}
              </span>
              <div className="grid grid-cols-9 gap-1.5 flex-1">
                {gates.map((gate) => {
                  const status = getGateStatus(gate, game)
                  const isInteractive = status !== 'locked'
                  const title = isInteractive
                    ? `${gate.name} (${status})`
                    : `${gate.name} — ${getGateUnlockRequirement(gate, game) || 'Locked'}`
                  const cellClass = status === 'mastered'
                    ? 'border-amber-200 bg-amber-300 shadow-[0_0_10px_rgba(252,211,77,0.55)]'
                    : status === 'completed'
                      ? 'border-transparent opacity-90'
                      : status === 'current'
                        ? 'border-amber-200 bg-amber-300/35 ring-1 ring-amber-300/60'
                        : status === 'available'
                          ? 'border-white/35 bg-white/15'
                          : 'border-white/10 bg-white/[0.03] opacity-50'

                  const style = status === 'completed'
                    ? { backgroundColor: arcana.color }
                    : undefined

                  if (!isInteractive) {
                    return (
                      <button
                        key={gate.id}
                        type="button"
                        title={title}
                        aria-label={title}
                        onClick={() => setLockedHint(title)}
                        className={`aspect-square rounded border transition-transform hover:scale-105 ${cellClass}`}
                      />
                    )
                  }

                  return (
                    <a
                      key={gate.id}
                      href={`#${ROUTES.gate(gate.id)}`}
                      title={title}
                      aria-label={title}
                      style={style}
                      className={`aspect-square rounded border transition-transform hover:scale-110 ${cellClass}`}
                    />
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-amber-400 inline-block" /> Completed</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border border-amber-200 bg-amber-300/35 inline-block" /> Current</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border border-white/15 bg-white/[0.04] inline-block" /> Locked</span>
        </div>
        {lockedHint && <span className="text-amber-200/90 truncate">{lockedHint}</span>}
      </div>
    </div>
  )
}
