import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Panel, H, Btn, Skeleton, CopyButton, StaggerGroup, StaggerItem } from '@/components/ui'
import { GATE_THEME_PRESETS } from '@/lib/gateThemes'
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

const GATE_REMEDIATION = {
  SEMANTIC_OFF: {
    summary: 'The backend server started without the SEMANTIC_REWARDS=1 environment flag.',
    actionLabel: 'Restart server with $env:SEMANTIC_REWARDS="1"',
  },
  SEMANTIC_APPROVAL_PENDING: {
    summary: 'One or more policy approvals (D-14, D-17, D-18, D-19) are disabled in config/approvals.json.',
    actionLabel: 'Set all 4 switches to true in config/approvals.json',
  },
  SEMANTIC_CONSENT_OFF: {
    summary: 'Your account has not opted into Gemini reflection review yet.',
    to: ROUTES.settings,
    actionLabel: 'Enable in Settings →',
  },
  SEMANTIC_NOT_CONFIGURED: {
    summary: 'No server Gemini key is configured.',
    actionLabel: 'Add the server key to .env and restart',
  },
}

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
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [testingSemantic, setTestingSemantic] = useState(false)
  const [themePreview, setThemePreview] = useState('default')
  const { semanticGates, refreshServerProgression, auth } = useGameStore()

  useEffect(() => subscribeExceptions((next) => setExceptions([...next])), [])
  useEffect(() => {
    if (auth?.token) refreshServerProgression()
  }, [auth?.token, refreshServerProgression])

  const checkSemanticStatus = async () => {
    setCheckingStatus(true)
    try {
      const r = await api.semanticStatus()
      setSemanticStatus(r)
    } finally {
      setCheckingStatus(false)
    }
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
          <Btn variant="ghost" onClick={checkSemanticStatus} disabled={checkingStatus}>
            {checkingStatus ? 'Checking status…' : 'Check semantic status'}
          </Btn>
          <Btn variant="ghost" onClick={testSemantic} disabled={testingSemantic}>
            {testingSemantic ? 'Testing semantic…' : 'Test semantic'}
          </Btn>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted mr-1">Aura preview:</span>
        {Object.entries(GATE_THEME_PRESETS).map(([key, preset]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setThemePreview(key)
              window.dispatchEvent(new CustomEvent('mythic:theme-preview', { detail: key }))
            }}
            className={`rounded-full border px-2.5 py-0.5 transition-colors ${
              themePreview === key
                ? 'border-ancient text-ink bg-white/10'
                : 'border-white/10 text-muted hover:text-ink hover:border-white/25'
            }`}
          >
            <span
              aria-hidden="true"
              className="inline-block w-2 h-2 rounded-full mr-1.5"
              style={{ backgroundColor: preset.accent }}
            />
            {key}
          </button>
        ))}
      </div>

      {(checkingStatus || testingSemantic) && (
        <Panel className="space-y-2" aria-busy="true">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-full" />
        </Panel>
      )}

      <AnimatePresence>
        {semanticStatus && !checkingStatus && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <Panel>
              <H>Semantic provider status</H>
              {semanticStatus.ok ? (
                <div className="text-xs space-y-2 text-muted">
                  <p>
                    Configured: <span className="text-ink font-semibold">{semanticStatus.configured ? 'Yes' : 'No (configure the Gemini key in server .env)'}</span> · Model: <span className="font-mono text-ink">{semanticStatus.model}</span>
                  </p>
                  {semanticStatus.requestId && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span>Request ID: <span className="font-mono tabular-nums text-ink">{semanticStatus.requestId}</span></span>
                      <CopyButton value={semanticStatus.requestId} label="Copy reqId" />
                    </div>
                  )}
                  <details className="pt-1">
                    <summary className="cursor-pointer text-xs text-muted hover:text-ink">Developer payload (JSON)</summary>
                    <pre className="mt-2 overflow-x-auto rounded bg-obsidian-2 p-2.5 font-mono text-[11px] text-muted">{JSON.stringify(semanticStatus, null, 2)}</pre>
                  </details>
                </div>
              ) : (
                <ExceptionNotice code={semanticStatus.error || EXCEPTION_CODES.SEMANTIC_PROVIDER_ERROR} message="Could not read semantic status." />
              )}
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      {auth?.token && semanticGates?.length > 0 && (
        <Panel>
          <H>Why isn't semantic running?</H>
          <StaggerGroup as="ul" className="space-y-2 text-xs">
            {semanticGates.map((g) => {
              const help = !g.ok ? GATE_REMEDIATION[g.reasonCode] : null
              return (
                <StaggerItem as="li" key={g.id} className={`spotlight-card rounded-lg border px-3 py-2.5 ${g.ok ? 'border-white/10 bg-white/[0.02]' : 'border-ember/35 bg-ember/5'}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`font-medium ${g.ok ? 'text-cosmic' : 'text-ember'}`}>
                      <span aria-hidden="true">{g.ok ? '✓' : '✗'} </span>{g.label}
                    </span>
                    <span className="font-mono tabular-nums text-muted">{g.reasonCode}</span>
                  </div>
                  {help && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-muted">
                      <span>{help.summary}</span>
                      {help.to ? (
                        <Link to={help.to} className="font-semibold text-cosmic underline">{help.actionLabel}</Link>
                      ) : (
                        <span className="font-mono text-[11px] text-ink">{help.actionLabel}</span>
                      )}
                    </div>
                  )}
                </StaggerItem>
              )
            })}
          </StaggerGroup>
        </Panel>
      )}

      <AnimatePresence>
        {semanticNote?.code && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="rounded-xl border border-ember/40 bg-ember/5 p-3 space-y-2"
          >
            <ExceptionNotice code={semanticNote.code} message={semanticNote.message} className="border-0 bg-transparent p-0" />
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
              <span>Check that your account is verified and the server Gemini key is configured.</span>
              <Link to={ROUTES.settings} className="text-cosmic underline">Open Settings →</Link>
              <button type="button" onClick={testSemantic} className="text-ink underline">Retry</button>
            </div>
          </motion.div>
        )}
        {semanticNote?.ok && (
          <motion.p
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="status"
            className="rounded-lg border border-cosmic/40 bg-cosmic/10 px-3 py-2 text-xs text-ink"
          >
            <span aria-hidden="true" className="mr-1.5 text-cosmic">✓</span>
            {semanticNote.message}
          </motion.p>
        )}
      </AnimatePresence>

      <Panel>
        <details open>
          <summary className="cursor-pointer list-none">
            <H>Registered features ({PROOF_REGISTRY.length})</H>
          </summary>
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
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-xs text-ancient whitespace-nowrap">{entry.id}</td>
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
        </details>
      </Panel>

      {manualEntries.length > 0 && (
        <Panel>
          <details>
            <summary className="cursor-pointer list-none">
              <H>Manual verification checklists ({manualEntries.length})</H>
            </summary>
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
          </details>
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
              <li key={ex.id} className="rounded-lg border border-ember/30 bg-ember/5 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-ancient">{ex.feature}</span> ·{' '}
                  <span className="font-mono text-ember">{ex.code}</span> ·{' '}
                  <span className="text-muted">{ex.severity}</span>
                  {ex.requestId && (
                    <>
                      {' '}· <span className="font-mono tabular-nums text-muted">req:{ex.requestId}</span>
                      <CopyButton value={ex.requestId} label="Copy" />
                    </>
                  )}
                </span>
                <span className="font-mono tabular-nums text-muted">{ex.at}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}
