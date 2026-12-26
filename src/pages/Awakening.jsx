import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useGameStore } from '@/store/useGameStore'
import { AVATARS, DIFFICULTY } from '@/config/constants'
import { Panel, Btn } from '@/components/ui'
import AmbientTreeBackdrop from '@/components/AmbientTreeBackdrop'
import AuthPanel from '@/components/AuthPanel'

const AREAS = ['Focus', 'Discipline', 'Communication', 'Emotional balance', 'Knowledge', 'Connection']
const SHADOWS = ['Distraction', 'Procrastination', 'Self-doubt', 'Burnout', 'Inconsistency']
const PEAK_HOURS = [
  { id: 'dawn', label: 'Dawn', time: '07:00' },
  { id: 'midday', label: 'Midday', time: '12:30' },
  { id: 'dusk', label: 'Dusk', time: '18:00' },
  { id: 'night', label: 'Night', time: '21:00' },
]

const field = 'w-full rounded-lg bg-[#090910]/85 border border-white/15 px-3 py-2 text-sm text-ink placeholder:text-white/35 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50'
const glassVars = {
  '--panel-glass-bg': 'rgba(12, 12, 20, 0.45)',
  '--panel-glass-blur': '20px',
}

export default function Awakening() {
  const { awaken, importSave, serverProgression } = useGameStore()
  const nav = useNavigate()
  const [f, setF] = useState({
    name: '',
    avatar: 'lantern',
    primaryGoal: '',
    difficulty: 'standard',
    dailyDuration: 25,
    improveAreas: [],
    shadow: '',
    peakHour: 'dawn',
    oath: '',
  })
  const [restoreMsg, setRestoreMsg] = useState(null)

  const set = (k, v) => setF((p) => ({ ...p, [k]: v }))
  const toggle = (a) => set('improveAreas', f.improveAreas.includes(a) ? f.improveAreas.filter((x) => x !== a) : [...f.improveAreas, a])
  const valid = f.name.trim().length > 0

  const submit = (e) => {
    e.preventDefault()
    if (!valid) return
    const peak = PEAK_HOURS.find((p) => p.id === f.peakHour)
    awaken({
      ...f,
      sigil: f.avatar,
      focusAreas: f.improveAreas,
      minutesPerDay: Number(f.dailyDuration) || 25,
      reminderTime: peak?.time || '07:00',
    })
    nav('/dashboard')
  }

  const onRestoreFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (serverProgression) {
      setRestoreMsg("This isn't available yet while server progress is on")
      return
    }
    const r = importSave(await file.text())
    if (r.ok) nav('/dashboard')
    else setRestoreMsg('That file is not a valid Mythic Levels save.')
  }

  const diffLabel = DIFFICULTY[f.difficulty]?.label || 'Standard'
  const focusPreview = f.improveAreas.length > 0 ? f.improveAreas.slice(0, 2).join(' & ') : 'Open path'

  return (
    <div className="relative min-h-screen" style={glassVars}>
      <AmbientTreeBackdrop intensity="vivid" />
      <main className="relative z-10 mx-auto max-w-6xl p-4 sm:p-6 lg:py-10 space-y-6">
        <header className="space-y-1">
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-amber-200/80">Initiation</p>
          <h1 className="font-display engraved text-3xl sm:text-4xl text-ancient">The Awakening</h1>
          <p className="text-sm text-muted max-w-2xl">
            Tell the system who is walking in. You can change nothing here by pretending — only by practicing.
          </p>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Initiation Form */}
          <form onSubmit={submit} className="lg:col-span-7 min-w-0" autoComplete="off">
            <Panel className="space-y-5 border border-white/12 backdrop-blur-xl">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Your name</span>
                <input
                  className={field}
                  value={f.name}
                  maxLength={40}
                  placeholder="How the Chamber addresses you"
                  onChange={(e) => set('name', e.target.value)}
                  required
                />
              </label>

              {/* Sigil 3x2 Crest Grid */}
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-ink">Sigil</legend>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {AVATARS.map((a) => {
                    const selected = f.avatar === a.id
                    return (
                      <label
                        key={a.id}
                        className={`cursor-pointer rounded-xl border p-3 transition-all ${
                          selected
                            ? 'border-amber-300/60 bg-amber-300/12 shadow-[0_0_20px_rgba(212,168,75,0.18)]'
                            : 'border-white/12 bg-white/[0.03] hover:border-white/25'
                        }`}
                      >
                        <input
                          type="radio"
                          name="avatar"
                          className="sr-only"
                          checked={selected}
                          onChange={() => set('avatar', a.id)}
                        />
                        <div className="flex items-center gap-2">
                          <span aria-hidden="true" className="text-lg text-amber-200">{a.glyph}</span>
                          <span className="text-xs font-semibold text-ink leading-tight">{a.label}</span>
                        </div>
                        {a.perk && <p className="mt-1.5 text-[11px] text-muted leading-snug">{a.perk}</p>}
                      </label>
                    )
                  })}
                </div>
              </fieldset>

              {/* Your Shadow */}
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-ink">Your Shadow <span className="text-xs font-normal text-muted">(primary obstacle)</span></legend>
                <div className="flex flex-wrap gap-2">
                  {SHADOWS.map((sh) => {
                    const active = f.shadow === sh
                    return (
                      <label
                        key={sh}
                        className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors ${
                          active ? 'border-amber-300/60 bg-amber-300/15 text-amber-100' : 'border-white/15 bg-white/[0.03] text-muted hover:text-ink'
                        }`}
                      >
                        <input
                          type="radio"
                          name="shadow"
                          className="sr-only"
                          checked={active}
                          onChange={() => set('shadow', sh)}
                        />
                        {sh}
                      </label>
                    )
                  })}
                </div>
              </fieldset>

              {/* Peak Hour */}
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-ink">Peak Hour <span className="text-xs font-normal text-muted">(when your mind is sharpest)</span></legend>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PEAK_HOURS.map((p) => {
                    const active = f.peakHour === p.id
                    return (
                      <label
                        key={p.id}
                        className={`cursor-pointer rounded-lg border px-3 py-2 text-center transition-colors ${
                          active ? 'border-amber-300/60 bg-amber-300/12 text-ink' : 'border-white/12 bg-white/[0.03] text-muted hover:text-ink'
                        }`}
                      >
                        <input
                          type="radio"
                          name="peakHour"
                          className="sr-only"
                          checked={active}
                          onChange={() => set('peakHour', p.id)}
                        />
                        <span className="block text-xs font-semibold">{p.label}</span>
                        <span className="block font-mono text-[10px] text-muted">{p.time}</span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-ink">Areas to improve</legend>
                <div className="flex flex-wrap gap-2">
                  {AREAS.map((a) => (
                    <label
                      key={a}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors ${
                        f.improveAreas.includes(a) ? 'border-mystic bg-mystic/20 text-ink' : 'border-white/15 bg-white/[0.03] text-muted hover:text-ink'
                      }`}
                    >
                      <input type="checkbox" className="sr-only" checked={f.improveAreas.includes(a)} onChange={() => toggle(a)} />
                      {a}
                    </label>
                  ))}
                </div>
              </fieldset>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Primary goal</span>
                <textarea
                  className={field}
                  rows={2}
                  placeholder="What are you training toward?"
                  value={f.primaryGoal}
                  onChange={(e) => set('primaryGoal', e.target.value)}
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Your Oath <span className="text-xs font-normal text-muted">(optional 7-day vow)</span></span>
                <input
                  className={field}
                  maxLength={200}
                  placeholder="For the next 7 days, I will…"
                  value={f.oath}
                  onChange={(e) => set('oath', e.target.value)}
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5">
                  <span className="text-sm font-medium text-ink">Difficulty</span>
                  <select className={field} value={f.difficulty} onChange={(e) => set('difficulty', e.target.value)}>
                    {Object.entries(DIFFICULTY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-sm font-medium text-ink">Minutes per day</span>
                  <input
                    type="number"
                    min={10}
                    max={90}
                    className={`${field} font-mono tabular-nums`}
                    value={f.dailyDuration}
                    onChange={(e) => set('dailyDuration', e.target.value)}
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Btn type="submit" disabled={!valid}>Cross the threshold</Btn>
                <span className="rounded-full border border-white/12 bg-white/[0.04] px-3 py-1 font-mono tabular-nums text-[11px] text-muted">
                  {diffLabel} · {Number(f.dailyDuration) || 25} min/day · {focusPreview}
                </span>
              </div>
            </Panel>
          </form>

          {/* Right Column: Unified Returning-User Auth + Quiet Save File Restore */}
          <div className="lg:col-span-5 space-y-4 min-w-0">
            <AuthPanel
              compact
              eyebrow="RETURNING SEEKER"
              title="Already walking this path?"
              subtitle="Sign in with Google or email to restore your cloud save."
              onSuccess={() => nav('/dashboard')}
            />

            <div className="rounded-xl border border-white/10 bg-[#0c0c14]/45 backdrop-blur-md px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-muted">Have an offline backup?</span>
              <label className="cursor-pointer underline text-cosmic hover:text-amber-200 transition-colors">
                Restore from a save file
                <input type="file" accept="application/json,.json" className="sr-only" onChange={onRestoreFile} />
              </label>
              {restoreMsg && <p role="alert" className="w-full text-ember mt-1">{restoreMsg}</p>}
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}
