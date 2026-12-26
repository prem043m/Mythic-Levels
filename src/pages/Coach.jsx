import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useGameStore } from '@/store/useGameStore'
import { api, ERROR_TEXT } from '@/services/api/client'
import { clearCoachHistory, loadCoachHistory, saveCoachHistory } from '@/services/coach/history'
import { Panel, Btn } from '@/components/ui'

const gateOf = (p) => `${p.currentArcana}-${String(p.currentGate).padStart(2, '0')}`

export default function Coach() {
  const { auth, game } = useGameStore()
  const accountKey = auth?.username ? auth.username.trim().toLowerCase() : 'guest'
  const [verified, setVerified] = useState(null)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [thread, setThread] = useState(() => loadCoachHistory(accountKey))
  const [error, setError] = useState(null)

  useEffect(() => {
    setThread(loadCoachHistory(accountKey))
  }, [accountKey])

  useEffect(() => {
    if (!auth) return undefined
    let active = true
    const refresh = () => api.me().then((r) => {
      if (!active) return
      if (r.status === 401 || r.error === 'unauthorized') {
        setSessionExpired(true)
        return
      }
      setSessionExpired(false)
      setVerified(r.ok ? r.verified : false)
    })
    refresh()
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('focus', refresh) }
  }, [auth])

  if (sessionExpired)
    return <Panel><h1 className="font-display text-2xl text-ancient mb-2">Session expired</h1>
      <p className="text-muted">Session expired — sign in again. <Link to="/settings" className="underline text-cosmic">Open Settings → Account &amp; Sync</Link>.</p></Panel>

  if (!auth)
    return <Panel><h1 className="font-display text-2xl text-ancient mb-2">Coach</h1>
      <p className="text-muted">The coach answers from the Gates’ own teachings and needs the backend. <Link to="/settings" className="underline text-cosmic">Sign in under Settings → Account</Link>.</p></Panel>

  if (verified === false)
    return <Panel><h1 className="font-display text-2xl text-ancient mb-2">Coach locked</h1>
      <p className="text-muted">Confirm your email to unlock the Coach. <Link to="/settings" className="underline text-cosmic">Open Settings → Account</Link></p></Panel>

  const ask = async (e) => {
    e.preventDefault()
    if (busy || q.trim().length < 3) return
    setBusy(true); setError(null)
    const question = q.trim()
    const r = await api.coach(question, gateOf(game.player))
    setBusy(false)
    if (!r.ok) return setError(ERROR_TEXT[r.error] || 'Something went wrong.')
    const nextEntry = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `coach-${Date.now()}`,
      question,
      answer: r.answer,
      sources: Array.isArray(r.sources) ? r.sources : [],
      createdAt: new Date().toISOString(),
    }
    setThread((t) => {
      const next = [nextEntry, ...t].slice(0, 50)
      saveCoachHistory(accountKey, next)
      return next
    })
    setQ('')
  }
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl text-ancient">Coach</h1>
      <form onSubmit={ask} className="flex flex-wrap items-center gap-2">
        <input aria-label="Ask the coach" className="flex-1 min-w-[200px] rounded-lg bg-obsidian-2 border border-ancient-dim/40 px-3 py-2" placeholder="How do I stop reacting so quickly?" maxLength={500} value={q} onChange={(e) => setQ(e.target.value)} />
        <Btn type="submit" disabled={busy}>{busy ? 'Searching…' : 'Ask'}</Btn>
        {thread.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setThread([])
              clearCoachHistory()
            }}
            className="rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-muted hover:text-ink hover:border-white/25 transition-colors"
          >
            Clear history
          </button>
        )}
      </form>
      {error && <p role="alert" className="text-ember">{error}</p>}
      {thread.map((m, i) => (
        <Panel key={m.id || i}>
          <p className="font-display mb-2">{m.question}</p>
          <p className="whitespace-pre-wrap">{m.answer}</p>
          {m.sources.length > 0 && (
            <p className="text-xs text-muted mt-3">Sources: {m.sources.map((s, j) => (
              <span key={s.id}>{j > 0 && ' · '}<Link className="underline text-cosmic" to={`/gate/${s.gateId}`}>{s.label}</Link></span>))}</p>
          )}
        </Panel>
      ))}
    </div>
  )
}
