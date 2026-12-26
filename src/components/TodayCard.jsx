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
export function TodayCard({ viewModel, onRetry, variant = 'default', className = '' }) {
  const [isWhyOpen, setIsWhyOpen] = useState(false)

  if (!viewModel) return null

  const surfaceClass = variant === 'floating'
    ? 'rounded-2xl backdrop-blur-md bg-black/45 border border-white/15 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.75)]'
    : 'chamber-section'

  const {
    state,
    kind,
    title,
    reason,
    stageDay,
    estimatedMinutes,
    scaffold,
    primaryAction,
  } = viewModel

  const hasReviewRoute = Boolean(ROUTES?.review || Object.values(ROUTES || {}).includes('/review'))

  // 1. LOADING SKELETON
  if (state === 'loading') {
    return (
      <section
        className={`today-card chamber-section min-h-[220px] flex flex-col justify-between animate-pulse ${className}`}
        aria-label="Loading today’s quest"
        aria-busy="true"
      >
        <h2 className="sr-only">Loading today’s quest</h2>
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
        className={`today-card today-card-error chamber-section ${className}`}
        aria-labelledby="today-card-error-title"
      >
        <div className="chamber-section-heading mb-2">
          <span className="today-chip today-chip-error inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full">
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
            className="mythic-button inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] focus-visible:ring-offset-2"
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
        className={`today-card today-card-locked chamber-section ${className}`}
        aria-labelledby="today-card-locked-title"
      >
        <div className="chamber-section-heading mb-2">
          <span className="today-chip today-chip-locked inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full text-muted">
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
              className="mythic-button inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] focus-visible:ring-offset-2"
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
        className={`today-card chamber-section ${className}`}
        aria-labelledby="today-card-done-title"
      >
        <div className="chamber-section-heading mb-2">
          <div className="flex items-center gap-2">
            <p className="world-eyebrow mb-0">Your next step</p>
            <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full text-ink">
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
            className="mythic-button-outline inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] focus-visible:ring-offset-2"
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
        className={`today-card chamber-section ${className}`}
        aria-labelledby="today-card-complete-title"
      >
        <div className="chamber-section-heading mb-2">
          <div className="flex items-center gap-2">
            <p className="world-eyebrow mb-0">Your next step</p>
            <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full text-ink">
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
            className="mythic-button inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] focus-visible:ring-offset-2"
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
      className={`today-card ${surfaceClass} p-4 sm:p-5 ${className}`}
      aria-labelledby="today-card-title"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="world-eyebrow m-0">Your next step</p>
            <span className="today-chip inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full text-ink">
              {chipText}
            </span>
            {typeof stageDay === 'number' && (
              <span className="text-xs font-mono tabular-nums text-muted">
                Stage Day {stageDay}
              </span>
            )}
            {typeof estimatedMinutes === 'number' && estimatedMinutes > 0 && (
              <span
                className="text-xs font-mono tabular-nums text-muted"
                aria-label={`Estimated duration ${estimatedMinutes} minutes`}
              >
                · ~{estimatedMinutes} min
              </span>
            )}
          </div>

          <h2 id="today-card-title" className="font-display text-xl sm:text-2xl text-ink">
            {title}
          </h2>

          {reason && (
            <p className="today-reason text-sm text-muted leading-relaxed max-w-prose">
              {reason}
            </p>
          )}
        </div>

        {primaryAction && (
          <div className="today-primary-action shrink-0">
            <Link
              to={primaryAction.route}
              className="mythic-button m-0 inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-5 py-2.5 rounded text-sm font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] focus-visible:ring-offset-2"
            >
              <span>{primaryAction.label}</span>
              <span aria-hidden="true" className="ml-1.5">→</span>
            </Link>
          </div>
        )}
      </div>

      {reason && (
        <div className="today-disclosure mt-3 pt-2 border-t border-white/5">
          <button
            type="button"
            onClick={() => setIsWhyOpen((prev) => !prev)}
            aria-expanded={isWhyOpen}
            aria-controls="today-why-content"
            className="today-why-button inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink min-h-[44px] py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] rounded"
          >
            <span>Why this?</span>
            <span aria-hidden="true">{isWhyOpen ? '▴' : '▾'}</span>
          </button>
          {isWhyOpen && (
            <div
              id="today-why-content"
              data-testid="today-why-reason"
              className="mt-2 p-3 rounded bg-white/5 border border-white/10 text-xs text-ink/90 leading-relaxed max-w-prose"
            >
              {reason}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
