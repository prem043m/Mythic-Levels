import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useGameStore } from '@/store/useGameStore'
import { DIFFICULTY } from '@/config/constants'
import { DAY_IDS } from '@/services/settings/settings'
import { api, ERROR_TEXT } from '@/services/api/client'
import { Panel, H, Btn, ToggleSwitch } from '@/components/ui'
import AmbientTreeBackdrop from '@/components/AmbientTreeBackdrop'
import AuthPanel from '@/components/AuthPanel'
import InviteCard from '@/components/InviteCard'
import { playTimerBell, playUiChime } from '@/services/audio/chimes'

const field = 'rounded-lg bg-[#090910]/85 border border-white/15 px-3 py-2 text-sm text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50'
const DURATIONS = [15, 20, 25, 30, 45, 60, 90]

const SETTINGS_TABS = [
  { id: 'practice', label: 'Practice' },
  { id: 'appearance', label: 'Appearance & Sound' },
  { id: 'account', label: 'Account & Sync' },
  { id: 'invite', label: 'Invite & Data' },
]

const GLASS_VAR_PRESETS = {
  solid: { '--panel-glass-bg': 'rgba(12, 12, 20, 0.92)', '--panel-glass-blur': '4px' },
  frosted: { '--panel-glass-bg': 'rgba(12, 12, 20, 0.62)', '--panel-glass-blur': '14px' },
  translucent: { '--panel-glass-bg': 'rgba(12, 12, 20, 0.36)', '--panel-glass-blur': '18px' },
}

function SettingSelectRow({ label, description, value, options, onChange }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 py-3.5 border-b border-white/6 last:border-0">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium text-ink">{label}</p>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      <select
        aria-label={label}
        className={`${field} shrink-0 min-w-[150px]`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
    </div>
  )
}

function SignedInAccount() {
  const { auth, sync, signOut, push, pull, resolveConflict } = useGameStore()
  const navigate = useNavigate()
  const [msg, setMsg] = useState(null)
  const [me, setMe] = useState(null)
  const [newEmail, setNewEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeMsg, setCodeMsg] = useState(null)

  useEffect(() => {
    if (!auth) return
    const refresh = () => api.me().then((r) => r.ok && setMe(r))
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [auth])

  const fail = (r) => setMsg(ERROR_TEXT[r.error] || 'Something went wrong.')
  const download = async () => {
    if (!confirm('Replace the progress on this device with the server copy?')) return
    const r = await pull()
    setMsg(r.ok ? (r.empty ? 'No save on the server yet.' : 'Downloaded.') : ERROR_TEXT[r.error])
  }
  const resend = async () => {
    const r = await api.resend()
    if (r.ok) setMsg(r.alreadyVerified ? 'Your email is already verified.' : 'Verification email sent.')
    else setMsg(ERROR_TEXT[r.error] || 'Could not send.')
  }
  const verifyCode = async (e) => {
    e.preventDefault()
    const r = await api.verifyOtp(code)
    if (r.ok) { setMe({ ...me, verified: true }); setCode(''); setCodeMsg('Your identity is confirmed.') }
    else setCodeMsg(ERROR_TEXT[r.error] || 'Could not verify that code.')
  }
  const changeEmail = async (e) => {
    e.preventDefault()
    const r = await api.setEmail(newEmail)
    if (!r.ok) return fail(r)
    setMe({ ...me, email: r.email, verified: false }); setNewEmail(''); setMsg('Check your inbox to confirm the new address.')
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-display text-base text-ink">{auth.username}</span>
            {me?.email && (
              <>
                <span aria-hidden="true" className="text-white/25">·</span>
                <span className="text-xs text-muted truncate">{me.email}</span>
              </>
            )}
            {me && (
              me.verified ? (
                <span className="inline-flex items-center rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
                  Verified ✓
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-ember/40 bg-ember/15 px-2.5 py-0.5 text-[11px] text-ember">
                  Not verified
                  {me.email && (
                    <button type="button" className="underline text-amber-200 hover:text-amber-100" onClick={resend}>
                      Resend email
                    </button>
                  )}
                </span>
              )
            )}
          </div>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] text-muted">
            {auth.syncReady ? 'Auto-sync active' : 'Manual sync'}
          </span>
        </div>

        <p className="text-xs text-muted">
          {auth.syncReady ? 'Changes upload automatically.' : 'Auto-sync starts after your first upload or download on this device.'}
        </p>

        {me && !me.email && (
          <p className="text-xs text-ember">No email on this account. Add one to verify it and enable password recovery.</p>
        )}

        {me?.email && !me.verified && (
          <form onSubmit={verifyCode} className="flex flex-wrap gap-2 pt-1">
            <input aria-label="Verification code" inputMode="numeric" pattern="\d{6}" maxLength={6} required className={field} placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
            <Btn type="submit" variant="ghost">Verify code</Btn>
            {codeMsg && <p role="status" className="w-full text-sm text-muted">{codeMsg}</p>}
          </form>
        )}

        {me && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted hover:text-ink transition-colors">
              {me.email ? 'Change email' : 'Add email'}
            </summary>
            <form onSubmit={changeEmail} className="flex flex-wrap gap-2 mt-2">
              <input aria-label="New email" type="email" className={field} placeholder="you@example.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              <Btn type="submit" variant="ghost">Save</Btn>
            </form>
          </details>
        )}
      </div>

      <p className="text-xs font-mono tabular-nums text-muted" role="status">
        {sync.status === 'syncing' && 'Syncing…'}
        {sync.status === 'ok' && (sync.at ? `Last synced ${new Date(sync.at).toLocaleString()}` : 'Up to date.')}
        {sync.status === 'conflict' && <span className="text-ember">{ERROR_TEXT.conflict}</span>}
        {sync.status === 'error' && <span className="text-ember">{ERROR_TEXT[sync.error] || 'Sync failed.'}</span>}
      </p>

      {sync.status === 'conflict' && (
        <div className="rounded-lg border border-ember/50 bg-ember/5 p-3 space-y-2" role="alert">
          <p className="text-sm">Your server copy changed since this device last synced. Nothing has been overwritten. Pick one:</p>
          <div className="flex flex-wrap gap-2">
            <Btn variant="ghost" onClick={() => confirm('Overwrite the server copy with this device’s progress?') && resolveConflict('mine')}>Keep this device’s progress</Btn>
            <Btn variant="ghost" onClick={() => confirm('Replace this device’s progress with the server copy?') && resolveConflict('server')}>Use the server’s progress</Btn>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Btn onClick={() => push()}>Upload this device’s progress</Btn>
        <Btn variant="ghost" onClick={download}>Download server copy</Btn>
        <Btn
          variant="ghost"
          onClick={async () => {
            await signOut()
            navigate('/', { replace: true })
          }}
          className="sm:ml-auto border-white/10 text-muted hover:text-ink"
        >
          Sign out
        </Btn>
      </div>
      {msg && <p className="text-sm text-muted" role="status">{msg}</p>}
    </div>
  )
}

export default function Settings() {
  const { game, updateSettings, exportJson, importSave, reset, auth, serverProgression, refreshServerProgression } = useGameStore()
  const reduceMotion = useReducedMotion()
  const s = game.settings
  const [activeTab, setActiveTab] = useState('practice')
  const [note, setNote] = useState(null)
  const [confirmErase, setConfirmErase] = useState(false)
  const [notifPerm, setNotifPerm] = useState(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission))
  const [aiStatus, setAiStatus] = useState(null)
  const [engineStatus, setEngineStatus] = useState(null)
  const [pingFeedback, setPingFeedback] = useState(null)
  const [pinging, setPinging] = useState(false)

  useEffect(() => {
    if (!auth?.token) {
      setEngineStatus(null)
      setPingFeedback(null)
      return undefined
    }
    let active = true
    api.getSettings().then((r) => {
      if (!active || !r?.ok) return
      if (Boolean(r.semanticConsent) !== Boolean(s.semanticAdvisory)) {
        updateSettings({ semanticAdvisory: Boolean(r.semanticConsent) })
      }
    }).catch(() => {})
    api.getProgressionHealth().then((r) => {
      if (!active || !r?.ok || !r?.aiStatus) return
      setEngineStatus(r.aiStatus)
    }).catch(() => {})
    refreshServerProgression()
    return () => { active = false }
  }, [auth?.token])

  const durations = DURATIONS.includes(s.dailyDuration) ? DURATIONS : [...DURATIONS, s.dailyDuration].sort((a, b) => a - b)
  const toggleDay = (d) => {
    const next = s.availableDays.includes(d) ? s.availableDays.filter((x) => x !== d) : [...s.availableDays, d]
    if (next.length) updateSettings({ availableDays: next })
  }
  const toggleReminders = async (on) => {
    setNote(null)
    if (!on) return updateSettings({ reminders: false })
    if (typeof Notification === 'undefined') {
      setNotifPerm('unsupported')
      return setNote('This browser does not support notifications.')
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    setNotifPerm(perm)
    if (perm !== 'granted') return setNote('Notifications are blocked. Allow them in your browser settings to use reminders.')
    updateSettings({ reminders: true })
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportJson()], { type: 'application/json' }))
    Object.assign(document.createElement('a'), { href: url, download: 'mythic-levels-save.json' }).click()
    URL.revokeObjectURL(url)
  }
  const onImport = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (serverProgression) {
      setNote("This isn't available yet while server progress is on")
      return
    }
    if (!file || !confirm('Replace all progress on this device with this file?')) return
    const r = importSave(await file.text())
    setNote(r.ok ? 'Save imported.' : 'That file is not a valid Mythic Levels save.')
  }

  const glassPanel = 'border border-white/12 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
  const glassVars = GLASS_VAR_PRESETS[s.glassTransparency || 'translucent'] || GLASS_VAR_PRESETS.translucent

  return (
    <div id="settings" className="relative" style={glassVars}>
      <AmbientTreeBackdrop intensity={s.backdropIntensity || 'subtle'} game={game} />

      <div className="relative z-10 space-y-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted">Preferences</p>
          <h1 className="font-display text-3xl text-ancient">Settings</h1>
        </div>

        {/* Sticky Glass Category Tab Bar */}
        <div
          role="tablist"
          aria-label="Settings categories"
          className="sticky top-14 z-20 flex items-center gap-1 overflow-x-auto rounded-xl border border-white/12 bg-[rgba(12,12,20,0.6)] p-1.5 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
        >
          {SETTINGS_TABS.map((tab) => {
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`relative whitespace-nowrap shrink-0 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50 ${
                  isActive ? 'text-ink' : 'text-muted hover:text-ink'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId={reduceMotion ? undefined : 'settings-tab'}
                    aria-hidden="true"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-lg border border-white/15 bg-white/[0.08]"
                    style={{
                      boxShadow: 'inset 0 -2px 0 var(--aura-accent, #d4a84b)',
                    }}
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            )
          })}
        </div>

        <AnimatePresence initial={false}>
          <motion.div
            key={activeTab}
            role="tabpanel"
            initial={reduceMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-4"
          >
            {activeTab === 'practice' && (
              <>
                <Panel className={glassPanel}>
                  <H>Daily Schedule</H>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <label className="block text-sm">Difficulty
                      <select className={`${field} w-full mt-1`} value={s.difficulty} onChange={(e) => updateSettings({ difficulty: e.target.value })}>
                        {Object.entries(DIFFICULTY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                      </select>
                    </label>
                    <label className="block text-sm">Minutes per day
                      <select className={`${field} w-full mt-1`} value={s.dailyDuration} onChange={(e) => updateSettings({ dailyDuration: e.target.value })}>
                        {durations.map((d) => <option key={d} value={d}>{d}</option>)}
                      </select>
                    </label>
                  </div>
                  <fieldset className="mt-4">
                    <legend className="text-sm mb-2">Practice days (others are rest days)</legend>
                    <div className="flex flex-wrap gap-2">
                      {DAY_IDS.map((d) => (
                        <label key={d} className={`cursor-pointer rounded-full border px-3 py-1 text-sm capitalize transition-colors ${s.availableDays.includes(d) ? 'border-amber-300/50 bg-amber-300/15 text-amber-100' : 'border-white/15 bg-white/[0.03] text-muted hover:text-ink'}`}>
                          <input type="checkbox" className="sr-only" checked={s.availableDays.includes(d)} onChange={() => toggleDay(d)} />
                          {d}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <p className="text-xs text-muted mt-3">Difficulty changes XP and duration for quests you complete from now on.</p>
                </Panel>

                <Panel className={glassPanel}>
                  <H>Reminders</H>
                  <ToggleSwitch
                    checked={Boolean(s.reminders)}
                    onChange={toggleReminders}
                    label={
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <span>Remind me to practice</span>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                            notifPerm === 'granted'
                              ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                              : notifPerm === 'denied'
                                ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                                : 'border-white/15 bg-white/[0.04] text-muted'
                          }`}
                        >
                          {notifPerm === 'granted' ? 'Granted' : notifPerm === 'denied' ? 'Blocked' : 'Not enabled'}
                        </span>
                      </span>
                    }
                    description="Browser notifications only fire while this app is open in a tab."
                  />
                  <label className="inline-flex items-center gap-3 text-sm mt-3">
                    <span>Time</span>
                    <input type="time" className={field} value={s.reminderTime || '18:00'} onChange={(e) => updateSettings({ reminderTime: e.target.value })} />
                  </label>
                  {note && <p role="status" className="text-sm text-ember mt-2">{note}</p>}
                </Panel>
              </>
            )}

            {activeTab === 'appearance' && (
              <>
                <Panel className={glassPanel}>
                  <H>Visuals</H>
                  <SettingSelectRow
                    label="Aura Theme"
                    description="Ambient color palette across the chamber."
                    value={s.auraTheme || 'auto'}
                    options={[
                      { value: 'auto', label: 'Auto (by Gate)' },
                      { value: 'ember', label: 'Ember' },
                      { value: 'jade', label: 'Jade' },
                      { value: 'celestial', label: 'Celestial' },
                    ]}
                    onChange={(v) => updateSettings({ auraTheme: v })}
                  />
                  <SettingSelectRow
                    label="World Tree Backdrop"
                    description="Visibility of the sacred World Tree behind Settings."
                    value={s.backdropIntensity || 'subtle'}
                    options={[
                      { value: 'off', label: 'Off' },
                      { value: 'subtle', label: 'Subtle' },
                      { value: 'vivid', label: 'Vivid' },
                    ]}
                    onChange={(v) => updateSettings({ backdropIntensity: v })}
                  />
                  <SettingSelectRow
                    label="Glass Transparency"
                    description="Surface translucency on panels."
                    value={s.glassTransparency || 'translucent'}
                    options={[
                      { value: 'solid', label: 'Solid' },
                      { value: 'frosted', label: 'Frosted' },
                      { value: 'translucent', label: 'Translucent' },
                    ]}
                    onChange={(v) => updateSettings({ glassTransparency: v })}
                  />
                  <SettingSelectRow
                    label="Motion"
                    description="Transition and ambient animation intensity."
                    value={s.motionMode || 'full'}
                    options={[
                      { value: 'full', label: 'Full' },
                      { value: 'reduced', label: 'Reduced' },
                    ]}
                    onChange={(v) => updateSettings({ motionMode: v })}
                  />
                </Panel>

                <Panel className={glassPanel}>
                  <H>Audio</H>
                  <div className="py-3.5 border-b border-white/6">
                    <ToggleSwitch
                      checked={Boolean(s.soundEffects)}
                      onChange={(v) => {
                        updateSettings({ soundEffects: v })
                        if (v) playUiChime()
                      }}
                      label="UI Sound Effects"
                      description="Subtle tactile chimes for quest completion and level-ups."
                    />
                  </div>
                  <div className="pt-3.5">
                    <ToggleSwitch
                      checked={s.timerBell ?? true}
                      onChange={(v) => {
                        updateSettings({ timerBell: v })
                        if (v) playTimerBell()
                      }}
                      label="Timer Bell"
                      description="Play a gentle bell when a quest or ritual timer ends."
                    />
                  </div>
                </Panel>
              </>
            )}

            {activeTab === 'account' && (
              <>
                {auth ? (
                  <Panel className={glassPanel}>
                    <H>Account &amp; Cloud Sync</H>
                    <SignedInAccount />
                  </Panel>
                ) : (
                  <AuthPanel key={auth?.username ?? 'guest'} />
                )}

                <Panel className={glassPanel}>
                  <H>AI Reflection Review</H>
                  <ToggleSwitch
                    checked={Boolean(s.semanticAdvisory)}
                    onChange={async (checked) => {
                      updateSettings({ semanticAdvisory: checked })
                      setAiStatus(null)
                      if (auth?.token) {
                        try {
                          const res = await api.updateSettings({ semanticConsent: checked, coachAiConsent: checked })
                          setAiStatus(res?.ok ? `AI reflection review ${checked ? 'enabled' : 'disabled'}.` : 'Could not save preference.')
                          const health = await api.getProgressionHealth().catch(() => null)
                          if (health?.ok && health?.aiStatus) setEngineStatus(health.aiStatus)
                          refreshServerProgression()
                        } catch {
                          setAiStatus('Could not reach server.')
                        }
                      }
                    }}
                    label="AI-assisted feedback on Gate reflections"
                    description="For owner review: when enabled, your stage reflection is checked with AI-assisted feedback and is never stored by the server."
                  />
                  {aiStatus && <p role="status" className="text-xs text-cosmic mt-2">{aiStatus}</p>}

                  {/* Live Engine Status Strip */}
                  {(() => {
                    const fallbackEval = s.semanticAdvisory
                      ? { status: 'fallback', label: 'Structured Check' }
                      : { status: 'off', label: 'Off' }
                    const evalPill = engineStatus?.evaluator || fallbackEval
                    const hasPersonal = Boolean(
                      game?.profile?.shadow
                      || game?.profile?.primaryGoal
                      || game?.player?.primaryGoal
                      || (Array.isArray(game?.profile?.focusAreas) && game.profile.focusAreas.length > 0),
                    )
                    const questPill = engineStatus?.questGenerator || (hasPersonal
                      ? { status: 'live', label: 'Personalized' }
                      : { status: 'local', label: 'Local Template' })

                    const evalTone = evalPill.status === 'live'
                      ? 'border-emerald-400/35 bg-emerald-400/10 text-emerald-200'
                      : evalPill.status === 'fallback'
                        ? 'border-amber-300/35 bg-amber-300/10 text-amber-200'
                        : 'border-white/10 bg-white/[0.03] text-muted'
                    const questTone = questPill.status === 'live'
                      ? 'border-emerald-400/35 bg-emerald-400/10 text-emerald-200'
                      : 'border-white/10 bg-white/[0.03] text-muted'
                    const semanticConsentOn = Boolean(s.semanticAdvisory)
                    const semanticPill = !semanticConsentOn
                      ? { label: 'Off', tone: 'border-white/10 bg-white/[0.03] text-muted' }
                      : evalPill.status === 'live'
                        ? { label: 'On', tone: 'border-emerald-400/35 bg-emerald-400/10 text-emerald-200' }
                        : { label: 'Fallback', tone: 'border-amber-300/35 bg-amber-300/10 text-amber-200' }

                    return (
                      <div className="mt-4 pt-3.5 border-t border-white/8 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${semanticPill.tone}`}>
                            <span className="text-white/60">Semantic Review:</span>
                            <span>{semanticPill.label}</span>
                          </span>
                          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${evalTone}`}>
                            <span className="text-white/60">Gate Evaluator:</span>
                            <span>{evalPill.label}</span>
                          </span>
                          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${questTone}`}>
                            <span className="text-white/60">Side Quest Generator:</span>
                            <span>{questPill.label}</span>
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          {pingFeedback && (
                            <span className={`text-xs font-mono tabular-nums ${pingFeedback.ok ? 'text-emerald-300' : 'text-amber-200'}`}>
                              {pingFeedback.text}
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={pinging || !auth?.token}
                            onClick={async () => {
                              setPinging(true)
                              setPingFeedback(null)
                              try {
                                const res = await api.getProgressionHealth({ ping: true })
                                if (res?.ping?.ok) {
                                  if (res?.aiStatus) setEngineStatus(res.aiStatus)
                                  setPingFeedback({ ok: true, text: `✓ Responding · ${res.ping.latencyMs}ms` })
                                } else {
                                  const reason = res?.ping?.errorCode || 'PROVIDER_UNAVAILABLE'
                                  setEngineStatus((prev) => ({
                                    ...(prev || res?.aiStatus || {}),
                                    evaluator: { status: 'fallback', mode: 'structured', label: 'Structured Check' },
                                  }))
                                  setPingFeedback({ ok: false, text: `Fallback active (${reason}) — check API key / consent` })
                                }
                              } catch {
                                setEngineStatus((prev) => ({
                                  ...(prev || {}),
                                  evaluator: { status: 'fallback', mode: 'structured', label: 'Structured Check' },
                                }))
                                setPingFeedback({ ok: false, text: 'Fallback active — check API key / consent' })
                              } finally {
                                setPinging(false)
                              }
                            }}
                            className="rounded-lg border border-white/12 bg-white/[0.03] px-2.5 py-1 text-xs font-medium text-muted hover:text-ink hover:border-white/25 disabled:opacity-40 transition-colors"
                          >
                            {pinging ? 'Testing…' : 'Test connection'}
                          </button>
                        </div>
                      </div>
                    )
                  })()}
                </Panel>
              </>
            )}

            {activeTab === 'invite' && (
              <>
                <Panel className={glassPanel}>
                  <H>Seeker’s Invitation</H>
                  <InviteCard />
                </Panel>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Panel className={glassPanel}>
                    <H>Save Management</H>
                    <div className="flex flex-wrap items-center gap-2">
                      <Btn variant="ghost" onClick={download}>Export save</Btn>
                      <label className="cursor-pointer rounded-lg border border-ancient-dim/70 px-4 py-2 min-h-[44px] inline-flex items-center font-semibold text-ink hover:border-ancient hover:bg-white/5 transition-colors">
                        Import save
                        <input type="file" accept="application/json,.json" className="sr-only" onChange={onImport} />
                      </label>
                    </div>
                    {note && <p role="status" className="text-sm text-ember mt-2">{note}</p>}
                  </Panel>

                  <Panel className={`${glassPanel} border-rose-500/25`}>
                    <H className="text-rose-300">Danger Zone</H>
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-medium text-ink">Erase all progress</p>
                        <p className="text-xs text-muted">Permanently removes your local save data from this device.</p>
                      </div>
                      <button
                        type="button"
                        className="shrink-0 rounded-lg border border-rose-500/35 px-4 py-2 min-h-[44px] font-semibold text-rose-400 hover:bg-rose-500/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/50"
                        onClick={() => {
                          if (serverProgression) {
                            setNote("This isn't available yet while server progress is on")
                            return
                          }
                          setConfirmErase(true)
                        }}
                      >
                        Erase all progress
                      </button>
                    </div>
                  </Panel>
                </div>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Confirmation Modal for Erase All Progress */}
      {confirmErase && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-labelledby="erase-confirm-title">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/35 bg-[#0c0c14] p-5 space-y-4 shadow-2xl">
            <h2 id="erase-confirm-title" className="font-display text-lg text-rose-300">Erase all progress?</h2>
            <p className="text-sm text-muted">
              This permanently removes your local save data from this device. This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Btn type="button" variant="ghost" onClick={() => setConfirmErase(false)}>Cancel</Btn>
              <button
                type="button"
                className="rounded-lg border border-rose-500/50 bg-rose-500/15 px-4 py-2 min-h-[44px] font-semibold text-rose-200 hover:bg-rose-500/25 transition-colors"
                onClick={() => {
                  setConfirmErase(false)
                  reset()
                }}
              >
                Confirm erase
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
