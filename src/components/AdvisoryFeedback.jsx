import { Link } from 'react-router-dom'
import ExceptionNotice from '@/components/ExceptionNotice'
import { SEMANTIC_STATUS_COPY } from '@/services/evaluation/advisory'

/**
 * Renders non-binding, authored-message advisory feedback after a stage submission.
 * Maps Section 5 semantic status codes to authored copy and next actions.
 * Never shows raw model text and never affects acceptance, XP, or mastery.
 */
export default function AdvisoryFeedback({ state, onRetry }) {
  if (!state || state.status === 'idle') return null

  if (state.status === 'loading') {
    return (
      <p role="status" className="mt-2 rounded-lg border border-white/15 bg-obsidian-2 px-3 py-2 text-xs text-muted">
        Reading your reflection…
      </p>
    )
  }

  if (state.status === 'error') {
    const meta = SEMANTIC_STATUS_COPY[state.code] || {
      message: 'Scored without the semantic check.',
      actionLabel: null,
      actionTo: null,
    }
    return (
      <div className="mt-2 space-y-1.5">
        <ExceptionNotice code={state.code} message={meta.message} />
        {meta.actionTo && (
          <Link to={meta.actionTo} className="inline-flex min-h-[44px] items-center text-xs underline text-cosmic">
            {meta.actionLabel}
          </Link>
        )}
        {meta.actionType === 'retry' && typeof onRetry === 'function' && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-[44px] items-center rounded border border-cosmic/40 px-3 py-1 text-xs text-cosmic hover:bg-cosmic/10"
          >
            {meta.actionLabel}
          </button>
        )}
      </div>
    )
  }

  if (state.status === 'ready' && state.advisory) {
    const { onTopic, strong, toAdd } = state.advisory
    return (
      <aside aria-label="Advisory feedback" className="mt-2 rounded-lg border border-cosmic/30 bg-cosmic/5 p-3 text-xs space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-cosmic/40 px-2 py-0.5 text-[11px] font-semibold text-cosmic">
            Advisory
          </span>
          <span className="text-muted">Does not affect acceptance or rewards</span>
        </div>
        <p className="text-ink">
          {onTopic ? 'On topic for this stage.' : 'Did not clearly connect to this stage’s action yet.'}
        </p>
        {strong.length > 0 && (
          <p className="text-cosmic">
            <span className="font-semibold">Strong:</span> {strong.join(' ')}
          </p>
        )}
        {toAdd.length > 0 && (
          <p className="text-muted">
            <span className="font-semibold text-ink">To add:</span> {toAdd.join(' ')}
          </p>
        )}
      </aside>
    )
  }

  return null
}
