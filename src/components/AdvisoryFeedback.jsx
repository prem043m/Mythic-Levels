import ExceptionNotice from '@/components/ExceptionNotice'

/**
 * Renders non-binding, authored-message advisory feedback after a stage submission.
 * Never shows raw model text and never affects acceptance, XP, or mastery.
 */
export default function AdvisoryFeedback({ state }) {
  if (!state || state.status === 'idle') return null

  if (state.status === 'loading') {
    return (
      <p role="status" className="mt-2 rounded-lg border border-white/15 bg-obsidian-2 px-3 py-2 text-xs text-muted">
        Reading your reflection…
      </p>
    )
  }

  if (state.status === 'error') {
    return (
      <ExceptionNotice
        className="mt-2"
        code={state.code}
        message="Scored without the semantic check."
      />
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
