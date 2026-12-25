import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Panel, H, Btn } from '@/components/ui'
import { PROOF_REGISTRY } from '@/proof/registry'
import {
  EXCEPTION_CODES,
  clearExceptions,
  getExceptions,
  getLatestExceptionFor,
  reportException,
  subscribeExceptions,
} from '@/proof/exceptions'
import { ROUTES } from '@/config/routes'
import { api, getAuth } from '@/services/api/client'
import { useGameStore } from '@/store/useGameStore'
import ExceptionNotice from '@/components/ExceptionNotice'

const STATUS_BADGE = {
  OK: { icon: '✓', label: 'OK', cls: 'border-cosmic/40 text-cosmic' },
  DEGRADED: { icon: '⚠', label: 'DEGRADED', cls: 'border-ancient/50 text-ancient' },
  EXCEPTION: { icon: '✕', label: 'EXCEPTION', cls: 'border-ember/50 text-ember' },
  MANUAL: { icon: '◎', label: 'MANUAL', cls: 'border-white/25 text-muted' },
  BLOCKED: { icon: '⊘', label: 'BLOCKED', cls: 'border-white/20 text-muted' },
}

const SYNTHETIC_SEMANTIC_PHRASE = {
  gateId: 'beast-01',
  stageDay: 1,
  phase: 'recognition',
  evidence: {
    situation: 'During morning study I noticed my phone on the desk.',
    reflection: 'I put the phone in another room and completed twenty minutes of reading without checking notifications.',
  },
}

function resolveRuntimeStatus(entry, exceptions, checkResults) {
  if (entry.status === 'manual') return 'MANUAL'
  if (entry.status === 'blocked') return 'BLOCKED'
  const latest = getLatestExceptionFor(entry.id)
  if (latest) {
    return latest.severity === 'error' ? 'EXCEPTION' : 'DEGRADED'
  }
  const check = checkResults[entry.id]
  if (check && !check.ok) return 'EXCEPTION'
  return 'OK'
}

export default function Diagnostics() {
  const [exceptions, setExceptions] = useState(() => getExceptions())
  const [checkResults, setCheckResults] = useState({})
  const [semanticNote, setSemanticNote] = useState(null)
  const [semanticStatus, setSemanticStatus] = useState(null)
  const [testingSemantic, setTestingSemantic] = useState(false)
  const { semanticGates, refreshServerProgression, auth } = useGameStore()

  useEffect(() => subscribeExceptions((next) => setExceptions([...next])), [])
  useEffect(() => {
    if (auth?.token) refreshServerProgression()
  }, [auth?.token, refreshServerProgression])

  const checkSemanticStatus = async () => {
    const r = await api.semanticStatus()
    setSemanticStatus(r)
  }

  const runLocalChecks = () => {
    const next = {}
    for (const entry of PROOF_REGISTRY) {
      if (typeof entry.runtimeCheck === 'function') {
        try {
          const result = entry.runtimeCheck()
          next[entry.id] = result
          if (!result.ok) {
            reportException({
              feature: entry.id,
              code: result.code || EXCEPTION_CODES.UNKNOWN,
              severity: 'error',
              detail: result.reason ? { reason: result.reason } : undefined,
            })
          }
        } catch {
          next[entry.id] = { ok: false, code: EXCEPTION_CODES.UNKNOWN }
          reportException({
            feature: entry.id,
            code: EXCEPTION_CODES.UNKNOWN,
            severity: 'error',
            detail: { reason: 'CHECK_THREW' },
          })
        }
      }
    }
    setCheckResults(next)
  }

  const testSemantic = async () => {
    setTestingSemantic(true)
    setSemanticNote(null)
    try {
      const token = getAuth()?.token
      const headers = { 'Content-Type': 'application/json' }
      if (token) headers.Authorization = `Bearer ${token}`
      const res = await fetch('/api/semantic-analysis', {
        method: 'POST',
        headers,
        body: JSON.stringify(SYNTHETIC_SEMANTIC_PHRASE),
      })
      if (!res.ok) {
        const code = res.status === 503 || res.status === 404 ? EXCEPTION_CODES.SEMANTIC_DISABLED : EXCEPTION_CODES.SEMANTIC_UNAVAILABLE
        reportException({
          feature: 'P-PRF-01',
          code,
          severity: 'warn',
          detail: { status: res.status },
        })
        setSemanticNote({ code, message: 'Semantic endpoint did not complete the synthetic check.' })
      } else {
        const data = await res.json().catch(() => null)
        if (!data || typeof data !== 'object') {
          reportException({ feature: 'P-PRF-01', code: EXCEPTION_CODES.SEMANTIC_MALFORMED, severity: 'error' })
          setSemanticNote({ code: EXCEPTION_CODES.SEMANTIC_MALFORMED, message: 'Semantic endpoint returned malformed output.' })
        } else {
          setSemanticNote({ ok: true, message: 'Synthetic semantic check succeeded.' })
        }
      }
    } catch {
      reportException({
        feature: 'P-PRF-01',
        code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE,
        severity: 'warn',
        detail: { reason: 'NETWORK_ERROR' },
      })
      setSemanticNote({ code: EXCEPTION_CODES.SEMANTIC_UNAVAILABLE, message: 'Semantic endpoint could not be reached.' })
    } finally {
      setTestingSemantic(false)
    }
  }

  const manualEntries = PROOF_REGISTRY.filter((e) => e.status === 'manual')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to={ROUTES.settings} className="text-sm text-muted underline">← Back to Settings</Link>
          <h1 className="font-display text-3xl text-ancient mt-1">Diagnostics</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={runLocalChecks}>Run checks</Btn>
          <Btn variant="ghost" onClick={checkSemanticStatus}>Check semantic status</Btn>
          <Btn variant="ghost" onClick={testSemantic} disabled={testingSemantic}>
            {testingSemantic ? 'Testing semantic…' : 'Test semantic'}
          </Btn>
        </div>
      </div>

      {semanticStatus && (
        <Panel>
          <H>Semantic provider status</H>
          {semanticStatus.ok ? (
            <div className="text-xs space-y-1 text-muted">
              <p>
                Configured: <span className="text-ink font-semibold">{semanticStatus.configured ? 'Yes' : 'No (configure the Gemini key in server .env)'}</span> · Model: <span className="font-mono text-ink">{semanticStatus.model}</span>
              </p>
              {semanticStatus.requestId && <p>Request ID: <span className="font-mono">{semanticStatus.requestId}</span></p>}
            </div>
          ) : (
            <ExceptionNotice code={semanticStatus.error || EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR} message="Could not read semantic status." />
          )}
        </Panel>
      )}

      {auth?.token && semanticGates?.length > 0 && (
        <Panel>
          <H>Why isn't semantic running?</H>
          <ul className="space-y-1.5 text-xs font-mono">
            {semanticGates.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-2 border-b border-white/10 pb-1">
                <span className={g.ok ? 'text-cosmic' : 'text-ember'}>
                  <span aria-hidden="true">{g.ok ? '✓' : '✗'} </span>{g.label}
                </span>
                <span className="text-muted">{g.reasonCode}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {semanticNote?.code && <ExceptionNotice code={semanticNote.code} message={semanticNote.message} />}
      {semanticNote?.ok && (
        <p role="status" className="rounded-lg border border-cosmic/40 bg-cosmic/10 px-3 py-2 text-xs text-ink">
          <span aria-hidden="true" className="mr-1.5 text-cosmic">✓</span>
          {semanticNote.message}
        </p>
      )}

      <Panel>
        <H>Registered features</H>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-white/10 text-xs text-muted">
                <th className="py-2 pr-3">ID</th>
                <th className="py-2 pr-3">Feature</th>
                <th className="py-2 pr-3">Runtime status</th>
                <th className="py-2">Last exception</th>
              </tr>
            </thead>
            <tbody>
              {PROOF_REGISTRY.map((entry) => {
                const state = resolveRuntimeStatus(entry, exceptions, checkResults)
                const badge = STATUS_BADGE[state]
                const latest = [...exceptions].reverse().find((ex) => ex.feature === entry.id) || null
                return (
                  <tr key={entry.id} className="border-b border-white/5 align-top">
                    <td className="py-2.5 pr-3 font-mono text-xs text-ancient whitespace-nowrap">{entry.id}</td>
                    <td className="py-2.5 pr-3">
                      <div>{entry.title}</div>
                      <div className="text-xs text-muted">{entry.area} · {entry.docRef}</div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${badge.cls}`}>
                        <span aria-hidden="true">{badge.icon}</span>
                        <span>{badge.label}</span>
                      </span>
                    </td>
                    <td className="py-2.5 text-xs text-muted">
                      {latest ? (
                        <span className="font-mono text-ember">{latest.code}</span>
                      ) : (
                        <span>None</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      {manualEntries.length > 0 && (
        <Panel>
          <H>Manual verification checklists</H>
          <div className="space-y-3">
            {manualEntries.map((entry) => (
              <div key={entry.id} className="rounded-lg border border-white/10 p-3">
                <p className="font-mono text-xs text-ancient">{entry.id} — {entry.title}</p>
                <ul className="mt-2 list-disc pl-5 text-xs text-muted space-y-1">
                  {(entry.checklist || []).map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel>
        <div className="flex items-center justify-between gap-2 mb-2">
          <H>Recent runtime exceptions ({exceptions.length})</H>
          {exceptions.length > 0 && (
            <Btn variant="ghost" onClick={() => clearExceptions()}>Clear log</Btn>
          )}
        </div>
        {exceptions.length === 0 ? (
          <p className="text-sm text-muted">No runtime exceptions recorded in this session.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {[...exceptions].reverse().map((ex) => (
              <li key={ex.id} className="rounded-lg border border-ember/30 bg-ember/5 px-3 py-2 flex flex-wrap justify-between gap-2">
                <span>
                  <span className="font-mono text-ancient">{ex.feature}</span> ·{' '}
                  <span className="font-mono text-ember">{ex.code}</span> ·{' '}
                  <span className="text-muted">{ex.severity}</span>
                  {ex.requestId && <> · <span className="font-mono text-muted">req:{ex.requestId}</span></>}
                </span>
                <span className="text-muted">{ex.at}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}
