import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ROUTES } from '@/config/routes'

/**
 * TodayCard component driven purely by TodayViewModel.
 * Supports ready, done-today, gate-complete, loading, error, and locked states per B1 §6.
 *
 * @param {Object} props
 * @param {import('@/selectors/today').TodayViewModel} props.viewModel
 * @param {() => void} [props.onRetry] - Retry callback for error state
 * @param {string} [props.className]
 */
export function TodayCard({ viewModel, onRetry, className = '' }) {
  const [isWhyOpen, setIsWhyOpen] = useState(false)

  if (!viewModel) return null

  const {
    state,
    kind,
    title,
    reason,
    stageDay,
    estimatedMinutes,
    scaffold,
    primaryAction,
    gate,
  } = viewModel

  const arcanaClass = gate?.arcanaId ? `arcana-${gate.arcanaId}` : ''
  const hasReviewRoute = Boolean(ROUTES?.review || Object.values(ROUTES || {}).includes('/review'))

  // 1. LOADING SKELETON
  if (state === 'loading') {
    return (
      <section
        className={`today-card chamber-section min-h-[220px] flex flex-col justify-between animate-pulse ${className}`}
        aria-label="Loading today’s quest"
        aria-busy="true"
      >
        <div className="chamber-section-heading">
          <div className="flex items-center gap-2">
            <span className="w-16 h-5 rounded-full bg-white/10 inline-block" />
            <span className="w-20 h-4 rounded bg-white/10 inline-block" />
          </div>
          <span className="w-12 h-4 rounded bg-white/10 inline-block" />
        </div>
        <div className="my-4">
          <div className="w-3/4 h-7 rounded bg-white/10 mb-2" />
          <div className="w-full h-4 rounded bg-white/10 mb-1" />
          <div className="w-2/3 h-4 rounded bg-white/10" />
        </div>
        <div className="pt-3 border-t border-white/5 flex items-center justify-between">
          <div className="w-28 h-10 rounded bg-white/10" />
        </div>
      </section>
    )
  }

  // 2. ERROR STATE
  if (state === 'error') {
    return (
      <section
        className={`today-card chamber-section border-ember/30 bg-ember/5 ${className}`}
        aria-labelledby="today-card-error-title"
      >
        <div className="chamber-section-heading mb-2">
          <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full border border-ember/40 bg-ember/10 text-ember">
            Error
          </span>
        </div>
        <h2 id="today-card-error-title" className="font-display text-2xl text-ink mb-2">
          {title || 'Save could not be loaded'}
        </h2>
        <p className="text-sm text-muted mb-4 leading-relaxed">
          {reason || 'There was a problem loading your save data.'}
        </p>
        <div className="today-action-row">
          <button
            type="button"
            onClick={onRetry}
            className="mythic-button inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ancient focus-visible:ring-offset-2"
          >
            <span>Try again</span>
            <span aria-hidden="true" className="ml-1.5">↻</span>
          </button>
        </div>
      </section>
    )
  }

  // 3. LOCKED STATE
  if (state === 'locked') {
    return (
      <section
        className={`today-card chamber-section border-ancient-dim/40 bg-obsidian/60 ${className}`}
        aria-labelledby="today-card-locked-title"
      >
        <div className="chamber-section-heading mb-2">
          <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full border border-ancient-dim/50 bg-white/5 text-muted">
            Locked
          </span>
        </div>
        <h2 id="today-card-locked-title" className="font-display text-2xl text-ink mb-2">
          {title || 'Progression locked'}
        </h2>
        <p className="text-sm text-muted mb-4 leading-relaxed">
          {reason || 'Your progression is temporarily locked pending review.'}
        </p>
        {hasReviewRoute ? (
          <div className="today-action-row">
            <Link
              to="/review"
              className="mythic-button inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ancient focus-visible:ring-offset-2"
            >
              <span>Review</span>
              <span aria-hidden="true" className="ml-1.5">→</span>
            </Link>
          </div>
        ) : (
          <p className="text-xs text-muted/70 italic mt-2">
            No active review page is available.
          </p>
        )}
      </section>
    )
  }

  // 4. DONE-TODAY STATE
  if (state === 'done-today') {
    return (
      <section
        className={`today-card chamber-section ${arcanaClass} ${className}`}
        aria-labelledby="today-card-done-title"
      >
        <div className="chamber-section-heading mb-2">
          <div className="flex items-center gap-2">
            <p className="world-eyebrow mb-0">Today’s Quest</p>
            <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full border border-ancient/40 bg-ancient/10 text-ink">
              Done for today
            </span>
          </div>
        </div>
        <h2 id="today-card-done-title" className="font-display text-2xl text-ink mb-2">
          {title || 'Rest, then continue tomorrow'}
        </h2>
        <p className="text-sm text-muted mb-5 leading-relaxed">
          {reason || 'You have reached today’s practice limit. Rest deeply; your path continues tomorrow.'}
        </p>
        <div className="today-action-row">
          <Link
            to={primaryAction?.route || ROUTES.journal}
            className="mythic-button-outline inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ancient focus-visible:ring-offset-2"
          >
            <span>{primaryAction?.label || 'Open Journal'}</span>
            <span aria-hidden="true" className="ml-1.5">→</span>
          </Link>
        </div>
      </section>
    )
  }

  // 5. GATE-COMPLETE STATE
  if (state === 'gate-complete') {
    return (
      <section
        className={`today-card chamber-section ${arcanaClass} ${className}`}
        aria-labelledby="today-card-complete-title"
      >
        <div className="chamber-section-heading mb-2">
          <div className="flex items-center gap-2">
            <p className="world-eyebrow mb-0">Today’s Quest</p>
            <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full border border-world-gold/40 bg-world-gold/10 text-world-gold">
              Gate complete
            </span>
          </div>
        </div>
        <h2 id="today-card-complete-title" className="font-display text-2xl text-ink mb-2">
          {title || 'Begin your next Gate'}
        </h2>
        <p className="text-sm text-muted mb-5 leading-relaxed">
          {reason || 'This Gate is complete and sealed. A new Gate awaits in the World Tree.'}
        </p>
        <div className="today-action-row">
          <Link
            to={primaryAction?.route || ROUTES.journey}
            className="mythic-button inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ancient focus-visible:ring-offset-2"
          >
            <span>{primaryAction?.label || 'Begin next Gate'}</span>
            <span aria-hidden="true" className="ml-1.5">→</span>
          </Link>
        </div>
      </section>
    )
  }

  // 6. READY STATE
  let chipText = 'Stage'
  if (scaffold) {
    chipText = 'Gentle'
  } else if (kind === 're-entry') {
    chipText = 'Re-entry'
  } else if (kind === 'revise') {
    chipText = 'Revise'
  } else if (kind === 'ritual') {
    chipText = 'Ritual'
  }

  return (
    <section
      className={`today-card chamber-section ${arcanaClass} ${className}`}
      aria-labelledby="today-card-title"
    >
      <div className="chamber-section-heading">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="world-eyebrow mb-0">Today’s Quest</p>
          <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full border border-ancient/40 bg-ancient/10 text-ink">
            {chipText}
          </span>
          {typeof stageDay === 'number' && (
            <span className="text-xs text-muted">
              Stage Day {stageDay}
            </span>
          )}
        </div>
        {typeof estimatedMinutes === 'number' && estimatedMinutes > 0 && (
          <span
            className="text-xs text-muted"
            aria-label={`Estimated duration ${estimatedMinutes} minutes`}
          >
            ~{estimatedMinutes} min
          </span>
        )}
      </div>

      <h2 id="today-card-title" className="font-display text-2xl text-ink mt-2 mb-3">
        {title}
      </h2>

      {reason && (
        <p className="today-reason text-sm text-muted mb-5 leading-relaxed">
          {reason}
        </p>
      )}

      {primaryAction && (
        <div className="today-primary-action mb-4">
          <Link
            to={primaryAction.route}
            className="mythic-button inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ancient focus-visible:ring-offset-2"
          >
            <span>{primaryAction.label}</span>
            <span aria-hidden="true" className="ml-1.5">→</span>
          </Link>
        </div>
      )}

      {reason && (
        <div className="today-disclosure pt-3 border-t border-white/5">
          <button
            type="button"
            onClick={() => setIsWhyOpen((prev) => !prev)}
            aria-expanded={isWhyOpen}
            aria-controls="today-why-content"
            className="today-why-button inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink min-h-[44px] py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ancient rounded"
          >
            <span>Why this?</span>
            <span aria-hidden="true">{isWhyOpen ? '▴' : '▾'}</span>
          </button>
          {isWhyOpen && (
            <div
              id="today-why-content"
              data-testid="today-why-reason"
              className="mt-2 p-3 rounded bg-white/5 border border-white/10 text-xs text-ink/90 leading-relaxed"
            >
              {reason}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
