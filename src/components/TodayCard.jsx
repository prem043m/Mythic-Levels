import { useState } from 'react'
import { Link } from 'react-router-dom'

/**
 * TodayCard component driven purely by TodayViewModel.
 * Rendered during 'ready' progression states.
 *
 * @param {Object} props
 * @param {import('@/selectors/today').TodayViewModel} props.viewModel
 * @param {string} [props.className]
 */
export function TodayCard({ viewModel, className = '' }) {
  const [isWhyOpen, setIsWhyOpen] = useState(false)

  if (!viewModel || viewModel.state !== 'ready') return null

  const {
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
