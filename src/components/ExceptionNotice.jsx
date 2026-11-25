/**
 * Calm one-line in-context notice shown when a feature degrades.
 * Always includes the structured exception code so failures are never silent.
 */
export default function ExceptionNotice({ code, message, className = '' }) {
  if (!code) return null
  return (
    <p
      role="status"
      className={`rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ink ${className}`}
    >
      <span aria-hidden="true" className="mr-1.5 text-ember">⚠</span>
      <span>{message}</span>{' '}
      <span className="font-mono text-ember">({code})</span>
    </p>
  )
}
