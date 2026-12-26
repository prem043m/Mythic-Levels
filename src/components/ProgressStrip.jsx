import { useState, useEffect } from 'react'

/**
 * ProgressStrip displays character level XP, gate mastery, and streak.
 * Kept strictly separate; computes no progression logic or reward math.
 *
 * @param {Object} props
 * @param {import('@/selectors/today').ProgressSummary} props.progress
 * @param {import('@/selectors/today').ProgressSummary|null} [props.initialProgress]
 * @param {string} [props.className]
 */
export function ProgressStrip({ progress, initialProgress = null, className = '' }) {
  const prefersReduced = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false

  const [displayed, setDisplayed] = useState(() => (
    initialProgress && !prefersReduced ? initialProgress : progress
  ))

  useEffect(() => {
    if (initialProgress && !prefersReduced && displayed !== progress) {
      const timer = setTimeout(() => {
        setDisplayed(progress)
      }, 50)
      return () => clearTimeout(timer)
    }
  }, [progress, initialProgress, prefersReduced, displayed])

  if (!progress) return null

  const target = displayed || progress
  const {
    characterLevel,
    xpIntoLevel,
    xpForLevel,
    gateMastery,
    streak,
  } = target

  const xpPercent = xpForLevel > 0
    ? Math.min(100, Math.round((xpIntoLevel / xpForLevel) * 100))
    : 0

  const masteryPercent = gateMastery != null
    ? Math.min(100, Math.max(0, Math.round(gateMastery * 100)))
    : null

  return (
    <section
      className={`progress-strip chamber-section p-4 ${className}`}
      aria-label="Progress summary"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
        {/* Character Level & XP Meter (shown below xl when SeekerPanel hides) */}
        <div
          className="progress-meter-col progress-meter-level min-w-0 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"
          title={`${xpIntoLevel} / ${xpForLevel} XP (${xpPercent}% of Level ${characterLevel})`}
        >
          <div className="flex justify-between items-center text-xs text-muted mb-1.5">
            <span className="font-medium text-ink">Character Lv {characterLevel}</span>
            <span className="font-mono tabular-nums">{xpIntoLevel} / {xpForLevel} XP</span>
          </div>
          <div
            role="progressbar"
            aria-label={`Character Level ${characterLevel} XP`}
            aria-valuenow={xpIntoLevel}
            aria-valuemin={0}
            aria-valuemax={xpForLevel}
            className="h-1.5 rounded-full bg-white/10 overflow-hidden"
          >
            <div
              className="h-full rounded-full progress-xp-fill transition-all duration-300"
              style={{ width: `${xpPercent}%` }}
            />
          </div>
        </div>

        {/* Gate Mastery Meter (strictly separate) */}
        <div
          className="progress-meter-col min-w-0 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"
          title={masteryPercent != null ? `Gate mastery: ${masteryPercent}%` : 'No active Gate'}
        >
          <div className="flex justify-between items-center text-xs text-muted mb-1.5">
            <span className="font-medium text-ink">Gate mastery</span>
            <span className="font-mono tabular-nums">{masteryPercent != null ? `${masteryPercent}%` : '—'}</span>
          </div>
          <div
            role="progressbar"
            aria-label="Gate mastery"
            aria-valuenow={masteryPercent ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1.5 rounded-full bg-white/10 overflow-hidden"
          >
            <div
              className="h-full rounded-full progress-mastery-fill transition-all duration-300"
              style={{ width: `${masteryPercent ?? 0}%` }}
            />
          </div>
        </div>

        {/* Quiet Streak Indicator */}
        <div
          className="progress-meter-col min-w-0 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2 flex items-center justify-between gap-3 text-xs text-muted"
          title={`Practice streak: ${streak} day${streak === 1 ? '' : 's'}`}
        >
          <span className="font-display text-sm text-ink">Streak</span>
          <span
            className="inline-flex items-center justify-center font-mono tabular-nums font-semibold text-ink px-3 py-0.5 rounded bg-white/5 border border-white/10 min-h-[28px] min-w-[32px]"
            aria-label={`Current streak: ${streak}`}
          >
            {streak}
          </span>
        </div>
      </div>
    </section>
  )
}
