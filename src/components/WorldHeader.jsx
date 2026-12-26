import { useState } from 'react'
import { motion } from 'framer-motion'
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
      className={`world-gate-banner chamber-section p-5 ${className}`}
      aria-label="Current journey header"
    >
      <div className="flex items-center justify-between gap-4 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <GateEmblem gate={gate} size="small" state="active" />
          <div className="min-w-0">
            <p className="world-eyebrow mb-0.5 text-xs text-muted tracking-wider uppercase truncate">
              {arcana?.name || gate.arcana} · Gate {gate.gateNumber}
            </p>
            <HeadingTag className="font-display text-lg sm:text-xl text-ink leading-tight m-0 truncate">
              {gate.name}
            </HeadingTag>
          </div>
        </div>

        {loreText && (
          <button
            type="button"
            onClick={() => setIsLoreOpen((prev) => !prev)}
            aria-expanded={isLoreOpen}
            aria-controls="gate-lore-content"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-muted hover:text-ink hover:border-white/25 whitespace-nowrap shrink-0 min-h-[36px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)]"
          >
            <span>About this Gate</span>
            <span aria-hidden="true">{isLoreOpen ? '▴' : '▾'}</span>
          </button>
        )}
      </div>

      {loreText && isLoreOpen && (
        <motion.div
          id="gate-lore-content"
          data-testid="gate-lore-disclosure"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="mt-3 pt-3 border-t border-white/5 text-xs text-muted leading-relaxed max-w-prose"
        >
          {loreText}
        </motion.div>
      )}
    </section>
  )
}
