import { lazy, Suspense, useEffect, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { HashRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom'
import { GATE_THEME_PRESETS, resolveGateTheme, themeStyleVars } from '@/lib/gateThemes'
import { useGameStore } from '@/store/useGameStore'
import { Panel, Btn, ErrorBoundary } from '@/components/ui'
import AmbientBackdrop from '@/components/AmbientBackdrop'
import Home from '@/pages/Home'
import Awakening from '@/pages/Awakening'
import Dashboard from '@/pages/Dashboard'
import Journey from '@/pages/Journey'
import Realm from '@/pages/Realm'
import Gate from '@/pages/Gate'
import Plan from '@/pages/Plan'
import Ritual from '@/pages/Ritual'
import Coach from '@/pages/Coach'
import Settings from '@/pages/Settings'
import Diagnostics from '@/pages/Diagnostics'
import { VerifyEmail, ForgotPassword, ResetPassword } from '@/pages/AuthPages'
import { useReminder } from '@/hooks/useReminder'
import { Journal, Analytics, Profile } from '@/pages/Others'
import WorldLayout from '@/components/WorldLayout'
import { shouldLoadPlayerSave } from '@/config/routes'

const isDevelopment = import.meta.env.MODE === 'development'
const EvaluationLab = isDevelopment
  ? lazy(() => import(/* @vite-ignore */ '/src/pages/EvaluationLab.jsx'))
  : null

function Shell() {
  const { status, saveError, loadError, reset, game } = useGameStore()
  useReminder(game?.settings)
  if (status === 'loading') return <p className="p-8 text-muted">Opening the gate…</p>
  if (status === 'error')
    return (
      <main className="mx-auto max-w-xl p-8">
        <Panel>
          <h1 className="font-display text-xl text-ember mb-2">Your save could not be read</h1>
          <p className="text-muted mb-4">Reason: {loadError}. Your stored data has not been touched. Start fresh only if you accept losing it.</p>
          <Btn variant="ghost" onClick={() => confirm('Erase the unreadable save?') && reset()}>Start fresh</Btn>
        </Panel>
      </main>
    )
  if (status === 'new') return <Navigate to="/awakening" replace />
  return (
    <>
      {saveError && <p role="alert" className="bg-ember/20 text-ember text-center text-sm py-2">Progress could not be saved to this browser. Export your save from Profile.</p>}
      <WorldLayout><ErrorBoundary><Outlet /></ErrorBoundary></WorldLayout>
    </>
  )
}

function ThemedRoot({ children }) {
  const location = useLocation()
  const [previewId, setPreviewId] = useState(null)
  useEffect(() => {
    setPreviewId(null)
  }, [location.pathname])
  useEffect(() => {
    const onPreview = (e) => setPreviewId(e.detail || null)
    window.addEventListener('mythic:theme-preview', onPreview)
    return () => window.removeEventListener('mythic:theme-preview', onPreview)
  }, [])
  const theme = (previewId && GATE_THEME_PRESETS[previewId]) || resolveGateTheme(location.pathname)
  return (
    <div className="aura-theme-root min-h-dvh" data-gate-theme={theme.id} style={themeStyleVars(theme)}>
      <AmbientBackdrop />
      {children}
    </div>
  )
}

export default function App() {
  const load = useGameStore((s) => s.load)
  const status = useGameStore((s) => s.status)
  const authToken = useGameStore((s) => s.auth?.token)
  const refreshServerProgression = useGameStore((s) => s.refreshServerProgression)
  const loadPlayerSave = shouldLoadPlayerSave(window.location.hash, isDevelopment)
  useEffect(() => { if (loadPlayerSave) load() }, [load, loadPlayerSave])
  useEffect(() => {
    if (status === 'ready' && authToken) {
      void refreshServerProgression()
    }
  }, [status, authToken, refreshServerProgression])
  return (
    <MotionConfig reducedMotion="user">
    <HashRouter>
      <ThemedRoot>
      <Routes>
        {isDevelopment && <Route path="/evaluation-test" element={<Suspense fallback={<p className="p-8 text-muted">Opening evaluation lab…</p>}><EvaluationLab /></Suspense>} />}
        <Route path="/" element={status === 'ready' ? <Navigate to="/dashboard" replace /> : <Home />} />
        <Route path="/awakening" element={status === 'ready' ? <Navigate to="/dashboard" replace /> : <Awakening />} />
        <Route path="/verify" element={<VerifyEmail />} />
        <Route path="/forgot" element={<ForgotPassword />} />
        <Route path="/reset" element={<ResetPassword />} />
        <Route element={<Shell />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/journey" element={<Journey />} />
          <Route path="/journey/:arcanaId" element={<Realm />} />
          <Route path="/arcanas" element={<Navigate to="/journey" replace />} />
          <Route path="/gate/:gateId" element={<Gate />} />
          <Route path="/ritual/:gateId" element={<Ritual />} />
          <Route path="/quests" element={<Plan />} />
          <Route path="/plan" element={<Navigate to="/quests" replace />} />
          <Route path="/coach" element={<Coach />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/diagnostics" element={<Diagnostics />} />
          <Route path="/journal" element={<Journal />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/profile" element={<Profile />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </ThemedRoot>
    </HashRouter>
    </MotionConfig>
  )
}
