/**
 * ProgressStrip displays character level XP, gate mastery, and streak.
 * Kept strictly separate; computes no progression logic or reward math.
 *
 * @param {Object} props
 * @param {import('@/selectors/today').ProgressSummary} props.progress
 * @param {string} [props.arcanaId]
 * @param {string} [props.className]
 */
export function ProgressStrip({ progress, arcanaId, className = '' }) {
  if (!progress) return null

  const {
    characterLevel,
    xpIntoLevel,
    xpForLevel,
    gateMastery,
    streak,
  } = progress

  const arcanaClass = arcanaId ? `arcana-${arcanaId}` : ''
  const xpPercent = xpForLevel > 0
    ? Math.min(100, Math.round((xpIntoLevel / xpForLevel) * 100))
    : 0

  const masteryPercent = gateMastery != null
    ? Math.min(100, Math.max(0, Math.round(gateMastery * 100)))
    : null

  return (
    <section
      className={`progress-strip chamber-section ${arcanaClass} ${className}`}
      aria-label="Progress summary"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
        {/* Character Level & XP Meter */}
        <div className="progress-meter-col">
          <div className="flex justify-between items-center text-xs text-muted mb-1.5">
            <span className="font-medium text-ink">Character Lv {characterLevel}</span>
            <span>{xpIntoLevel} / {xpForLevel} XP</span>
          </div>
          <div
            role="progressbar"
            aria-label={`Character Level ${characterLevel} XP`}
            aria-valuenow={xpIntoLevel}
            aria-valuemin={0}
            aria-valuemax={xpForLevel}
            className="h-2 rounded-full bg-white/10 overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-mystic to-cosmic transition-all duration-300"
              style={{ width: `${xpPercent}%` }}
            />
          </div>
        </div>

        {/* Gate Mastery Meter (strictly separate) */}
        <div className="progress-meter-col">
          <div className="flex justify-between items-center text-xs text-muted mb-1.5">
            <span className="font-medium text-ink">Gate mastery</span>
            <span>{masteryPercent != null ? `${masteryPercent}%` : '—'}</span>
          </div>
          <div
            role="progressbar"
            aria-label="Gate mastery"
            aria-valuenow={masteryPercent ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 rounded-full bg-white/10 overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-ancient to-world-gold transition-all duration-300"
              style={{ width: `${masteryPercent ?? 0}%` }}
            />
          </div>
        </div>

        {/* Quiet Streak Indicator */}
        <div className="progress-meter-col flex items-center justify-between md:justify-end gap-3 text-xs text-muted">
          <span className="font-display text-sm text-ink">Streak</span>
          <span
            className="inline-flex items-center justify-center font-semibold text-ink px-3 py-1 rounded bg-white/5 border border-white/10 min-h-[32px] min-w-[32px]"
            aria-label={`Current streak: ${streak}`}
          >
            {streak}
          </span>
        </div>
      </div>
    </section>
  )
}
