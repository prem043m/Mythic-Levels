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
export function WorldHeader({ gate, headingLevel = 3, className = '' }) {
  const [isLoreOpen, setIsLoreOpen] = useState(false)

  if (!gate) return null

  const arcana = getArcana(gate.arcana)
  const loreText = gate.description || gate.lore || ''
  const HeadingTag = `h${headingLevel}`

  return (
    <section
      className={`world-header chamber-section ${className}`}
      aria-label="Current journey header"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <GateEmblem gate={gate} size="small" state="active" />
          <div>
            <p className="world-eyebrow mb-0.5 text-xs text-muted tracking-wider uppercase">
              {arcana?.name || gate.arcana} · Gate {gate.gateNumber}
            </p>
            <HeadingTag className="font-display text-xl text-ink leading-tight m-0">
              {gate.name}
            </HeadingTag>
          </div>
        </div>

        {loreText && (
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setIsLoreOpen((prev) => !prev)}
              aria-expanded={isLoreOpen}
              aria-controls="gate-lore-content"
              className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink min-h-[44px] py-2 px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] rounded"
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
    </section>
  )
}
