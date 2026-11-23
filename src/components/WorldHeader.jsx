import { useState } from 'react'
import { getArcana } from '@/data/catalog'
import { GateEmblem } from '@/components/ProgressionIdentity'

/**
 * Slim world header displaying current Arcana, Gate identity, and collapsed lore disclosure.
 * Takes over the identity representation from CurrentJourneyPanel.
 *
 * @param {Object} props
 * @param {Object} props.gate - Gate object from catalog
 * @param {string} [props.className]
 */
export function WorldHeader({ gate, className = '' }) {
  const [isLoreOpen, setIsLoreOpen] = useState(false)

  if (!gate) return null

  const arcana = getArcana(gate.arcana)
  const loreText = gate.description || gate.lore || ''
  const arcanaClass = gate.arcana ? `arcana-${gate.arcana}` : ''

  return (
    <header
      className={`world-header chamber-section ${arcanaClass} ${className}`}
      aria-label="Current journey header"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <GateEmblem gate={gate} size="small" state="active" />
          <div>
            <p className="world-eyebrow mb-0.5 text-xs text-muted tracking-wider uppercase">
              {arcana?.name || gate.arcana} · Gate {gate.gateNumber}
            </p>
            <h1 className="font-display text-xl text-ink leading-tight m-0">
              {gate.name}
            </h1>
          </div>
        </div>

        {loreText && (
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setIsLoreOpen((prev) => !prev)}
              aria-expanded={isLoreOpen}
              aria-controls="gate-lore-content"
              className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink min-h-[44px] py-2 px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-ancient rounded"
            >
              <span>About this Gate</span>
              <span aria-hidden="true">{isLoreOpen ? '▴' : '▾'}</span>
            </button>
          </div>
        )}
      </div>

      {loreText && isLoreOpen && (
        <div
          id="gate-lore-content"
          data-testid="gate-lore-disclosure"
          className="mt-3 pt-3 border-t border-white/5 text-xs text-muted leading-relaxed"
        >
          {loreText}
        </div>
      )}
    </header>
  )
}
