import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useGameStore } from '@/store/useGameStore'
import { ERROR_TEXT } from '@/services/api/client'
import { Btn } from '@/components/ui'

const field = 'w-full rounded-lg bg-[#0e0e16]/90 border border-white/15 px-3 py-2.5 text-sm text-ink placeholder:text-white/35 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50'

function loadGoogleGsiScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('no-window'))
  if (window.google?.accounts?.id) return Promise.resolve(window.google)
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-gsi-client="true"]')
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google), { once: true })
      existing.addEventListener('error', () => reject(new Error('gsi-load-failed')), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.dataset.gsiClient = 'true'
    script.onload = () => resolve(window.google)
    script.onerror = () => reject(new Error('gsi-load-failed'))
    document.head.appendChild(script)
  })
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
    </svg>
  )
}

const BENEFITS = [
  {
    glyph: '✦',
    title: 'Cross-Device Sync',
    text: 'Pick up your active Gate on phone or desktop.',
  },
  {
    glyph: '◈',
    title: 'Protected Streak',
    text: 'Your XP, reflections, and 27-Gate progress stay backed up.',
  },
  {
    glyph: '✧',
    title: 'Private by Default',
    text: 'Your chronicle stays yours; AI review is always optional.',
  },
]

export default function AuthPanel({ onSuccess, compact = false, eyebrow = 'THE WORLD CHAMBER', title = 'Enter the Chamber', subtitle = 'Twenty-seven Gates. One quiet transformation.' }) {
  const { signIn, signInWithGoogle } = useGameStore()
  const [mode, setMode] = useState('login')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [msg, setMsg] = useState(null)
  const [googleNote, setGoogleNote] = useState(null)
  const [busy, setBusy] = useState(false)

  const clientId = import.meta.env?.VITE_GOOGLE_CLIENT_ID || ''

  const handleGoogle = async () => {
    setMsg(null)
    setGoogleNote(null)
    if (!clientId) {
      setGoogleNote('Google Sign-In needs VITE_GOOGLE_CLIENT_ID configured')
      return
    }
    setBusy(true)
    try {
      const g = await loadGoogleGsiScript()
      if (!g?.accounts?.id) {
        setGoogleNote('Google Sign-In is unavailable in this browser.')
        setBusy(false)
        return
      }
      g.accounts.id.initialize({
        client_id: clientId,
        callback: async (response) => {
          if (!response?.credential) {
            setGoogleNote('Google Sign-In was cancelled.')
            setBusy(false)
            return
          }
          const r = await signInWithGoogle(response.credential)
          setBusy(false)
          if (!r?.ok) {
            setMsg(ERROR_TEXT[r?.error] || 'Could not complete Google Sign-In.')
            return
          }
          onSuccess?.()
        },
      })
      g.accounts.id.prompt((notification) => {
        if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) {
          setBusy(false)
        }
      })
    } catch {
      setBusy(false)
      setGoogleNote('Could not load Google Sign-In.')
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setMsg(null)
    setGoogleNote(null)

    if (!username.trim()) {
      setMsg(mode === 'login' ? 'Enter your username or email.' : 'Choose a username (3–32 characters).')
      return
    }
    if (mode === 'register' && !email.trim()) {
      setMsg('Enter a valid email address.')
      return
    }
    if (password.length < 8) {
      setMsg('Password must be at least 8 characters.')
      return
    }

    setBusy(true)
    try {
      const r = await signIn(mode, username, password, email)
      if (!r?.ok) {
        setMsg(ERROR_TEXT[r?.error] || 'Something went wrong.')
        return
      }
      setPassword('')
      if (mode === 'register') {
        setMsg('Account created. Check your inbox to confirm your email.')
      }
      onSuccess?.()
    } finally {
      setBusy(false)
    }
  }

  const authCard = (
    <div className={`${compact ? '' : 'lg:col-span-7 '}bg-[#0c0c14]/55 backdrop-blur-xl border border-white/12 rounded-2xl p-6 space-y-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]`}>
      <div className="space-y-1">
        <p className="text-[10px] tracking-[0.22em] text-[var(--aura-accent)] uppercase font-mono">
          {eyebrow}
        </p>
        <h3 className="font-display text-2xl text-white">{title}</h3>
        <p className="text-sm text-white/60">
          {subtitle}
        </p>
      </div>

        {/* Primary Action: Continue with Google */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={handleGoogle}
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 min-h-[44px] text-sm font-medium text-white hover:bg-white/[0.11] hover:border-white/25 transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50"
          >
            <GoogleLogo />
            <span>Continue with Google</span>
          </button>
          {googleNote && (
            <p role="status" className="text-center text-xs text-amber-200/90">
              {googleNote}
            </p>
          )}
        </div>

        {/* Divider */}
        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-white/10" aria-hidden="true" />
          <span className="text-[11px] text-white/45 uppercase tracking-wider">or with email</span>
          <span className="h-px flex-1 bg-white/10" aria-hidden="true" />
        </div>

        {/* Sign In / Create Account toggle */}
        <div role="tablist" aria-label="Authentication mode" className="grid grid-cols-2 rounded-xl border border-white/10 bg-white/[0.03] p-1">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => { setMode('login'); setMsg(null) }}
            className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
              mode === 'login' ? 'bg-white/10 text-white' : 'text-white/55 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            onClick={() => { setMode('register'); setMsg(null) }}
            className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
              mode === 'register' ? 'bg-white/10 text-white' : 'text-white/55 hover:text-white'
            }`}
          >
            Create Account
          </button>
        </div>

        {/* Email / Password Form */}
        <form onSubmit={submit} className="space-y-3" autoComplete="off" noValidate>
          <label className="block space-y-1">
            <span className="text-xs text-white/70">{mode === 'login' ? 'Username or email' : 'Username'}</span>
            <input
              aria-label={mode === 'login' ? 'Username or email' : 'Username'}
              autoComplete="off"
              className={field}
              placeholder={mode === 'login' ? 'seeker@example.com' : 'seeker'}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>

          {mode === 'register' && (
            <label className="block space-y-1">
              <span className="text-xs text-white/70">Email</span>
              <input
                aria-label="Email"
                type="email"
                autoComplete="off"
                className={field}
                placeholder="seeker@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="text-xs text-white/70">Password</span>
            <div className="relative">
              <input
                aria-label="Password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                className={`${field} pr-12`}
                placeholder="Password (8+ chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-[11px] font-mono text-white/55 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          {msg && (
            <p role="alert" className="text-xs text-ember">
              {msg}
            </p>
          )}

          <Btn type="submit" disabled={busy} className="w-full">
            {mode === 'login' ? 'Enter the Chamber' : 'Begin the Journey'}
          </Btn>

          {mode === 'login' && (
            <div className="text-center pt-1">
              <Link to="/forgot" className="text-xs text-white/55 underline hover:text-amber-200 transition-colors">
                Forgot password?
              </Link>
            </div>
          )}
        </form>
      </div>
  )

  if (compact) return authCard

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      {/* Left Column: Atmospheric Brand Panel */}
      <div className="lg:col-span-5 rounded-2xl border border-amber-300/20 bg-gradient-to-br from-amber-300/[0.08] via-[#0c0c14]/65 to-[#090910]/85 backdrop-blur-xl p-6 flex flex-col justify-between gap-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
        <div className="space-y-3">
          <div className="inline-grid h-11 w-11 place-items-center rounded-full border border-amber-300/40 bg-amber-300/10 text-amber-200 text-lg">
            <span aria-hidden="true">✦</span>
          </div>
          <h3 className="font-display text-xl text-white leading-snug">
            Cloud-Bound Across Every Realm
          </h3>
        </div>

        <ul className="space-y-4">
          {BENEFITS.map((item) => (
            <li key={item.title} className="flex items-start gap-3">
              <span aria-hidden="true" className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-amber-300/25 bg-amber-300/[0.08] text-xs text-amber-200">
                {item.glyph}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">{item.title}</p>
                <p className="text-xs text-muted leading-relaxed">{item.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {authCard}
    </div>
  )
}
