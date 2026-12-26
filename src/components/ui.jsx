import { Component, useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { motion, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { ROUTES } from '@/config/routes'

const EASE_OUT = [0.22, 1, 0.36, 1]

export const Panel = ({ className = '', children, ...rest }) => (
  <motion.section
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.2, ease: EASE_OUT }}
    className={`panel rounded-xl p-5 ${className}`}
    {...rest}
  >
    {children}
  </motion.section>
)

export const H = ({ children, className = '' }) => (
  <h2 className={`rune-rule font-display text-ancient engraved text-sm mb-4 ${className}`}>{children}</h2>
)

export const Btn = ({ variant = 'primary', className = '', ...p }) => (
  <motion.button
    whileHover={p.disabled ? undefined : { y: -1 }}
    whileTap={p.disabled ? undefined : { scale: 0.98 }}
    transition={{ duration: 0.15, ease: EASE_OUT }}
    {...p}
    className={`rounded-lg px-4 py-2 min-h-[44px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
      variant === 'primary'
        ? 'bg-gradient-to-b from-[#e0c383] to-ancient text-void hover:shadow-[0_0_18px_rgba(200,169,107,0.45)]'
        : 'border border-ancient-dim/70 text-ink hover:border-ancient hover:bg-white/5'
    } ${className}`}
  />
)

export function SpotlightCard({ className = '', children, ...rest }) {
  const onMouseMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`)
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`)
  }
  return (
    <div onMouseMove={onMouseMove} className={`panel spotlight-card rounded-xl p-5 ${className}`} {...rest}>
      {children}
    </div>
  )
}

export function StaggerGroup({ children, className = '', as = 'div', ...rest }) {
  const Tag = as === 'ul' ? motion.ul : as === 'ol' ? motion.ol : motion.div
  return (
    <Tag
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: 0.045 } },
      }}
      className={className}
      {...rest}
    >
      {children}
    </Tag>
  )
}

export function StaggerItem({ children, className = '', as = 'div', ...rest }) {
  const Tag = as === 'li' ? motion.li : motion.div
  return (
    <Tag
      variants={{
        hidden: { opacity: 0, y: 8 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE_OUT } },
      }}
      className={className}
      {...rest}
    >
      {children}
    </Tag>
  )
}

export function AnimatedNumber({ value, className = '' }) {
  const numeric = Number(value) || 0
  const reduce = useReducedMotion()
  const spring = useSpring(numeric, { stiffness: 180, damping: 24, mass: 0.6 })
  const display = useTransform(spring, (v) => Math.round(v))

  useEffect(() => {
    spring.set(numeric)
  }, [numeric, spring])

  if (reduce) {
    return <span className={`font-mono tabular-nums ${className}`}>{Math.round(numeric)}</span>
  }
  return <motion.span className={`font-mono tabular-nums ${className}`}>{display}</motion.span>
}

export function Skeleton({ className = 'h-4 w-full' }) {
  return <div aria-hidden="true" className={`skeleton-shimmer rounded-md ${className}`} />
}

export function CopyButton({ value, label = 'Copy', className = '' }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(String(value))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? `${label} copied` : label}
      className={`inline-flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] font-mono text-muted hover:text-ink hover:border-ancient-dim/60 transition-colors ${className}`}
    >
      {copied ? 'Copied ✓' : label}
    </button>
  )
}

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false }
  }
  static getDerivedStateFromError() {
    return { hasError: true }
  }
  render() {
    if (this.state.hasError) {
      return (
        <Panel className="max-w-lg mx-auto my-8 space-y-3" role="alert">
          <H>Something went wrong</H>
          <p className="text-sm text-muted">This view encountered an unexpected error. Your saved progress is safe.</p>
          <Btn variant="ghost" onClick={() => this.setState({ hasError: false })}>Try again</Btn>
        </Panel>
      )
    }
    return this.props.children
  }
}

export function ToggleSwitch({ checked, onChange, label, description, disabled = false }) {
  return (
    <label className={`flex items-start justify-between gap-4 py-1.5 min-h-[44px] ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
      <span className="space-y-0.5">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </span>
      <span className="relative inline-flex h-7 w-12 shrink-0 items-center justify-center">
        <input
          type="checkbox"
          className="sr-only peer"
          checked={Boolean(checked)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span
          aria-hidden="true"
          className={`flex h-7 w-12 items-center rounded-full border p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-cosmic ${
            checked
              ? 'border-cosmic bg-cosmic/30 justify-end'
              : 'border-ancient-dim/50 bg-obsidian-2 justify-start'
          }`}
        >
          <span
            className={`h-5 w-5 rounded-full transition-colors ${
              checked ? 'bg-cosmic' : 'bg-muted/70'
            }`}
          />
        </span>
      </span>
    </label>
  )
}

export const Bar = ({ value, label, className = '' }) => {
  const pct = Math.round(Math.min(1, Math.max(0, value || 0)) * 100)
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
      className={`h-2 rounded-full bg-white/10 overflow-hidden ${className}`}>
      <motion.div
        className="h-full rounded-full"
        style={{
          background: 'linear-gradient(90deg, var(--aura-accent, var(--color-mystic)), color-mix(in srgb, var(--aura-accent, var(--color-cosmic)) 65%, var(--color-cosmic)))',
        }}
        initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.6, ease: EASE_OUT }} />
    </div>
  )
}

export function Ring({ value, size = 104, label, children }) {
  const r = size / 2 - 6
  const c = 2 * Math.PI * r
  const v = Math.min(1, Math.max(0, value || 0))
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-ancient)" strokeWidth="6"
          strokeLinecap="round" strokeDasharray={c} initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - v) }} transition={{ duration: 1, ease: 'easeOut' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  )
}

const links = [[ROUTES.world, 'Dashboard'], [ROUTES.quests, 'Plan'], [ROUTES.journey, 'Arcanas'], [ROUTES.coach, 'Coach'], [ROUTES.journal, 'Journal'], [ROUTES.analytics, 'Analytics'], [ROUTES.profile, 'Profile'], [ROUTES.settings, 'Settings']]

export function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-ancient-dim/30 bg-obsidian/80 backdrop-blur-md">
      <nav aria-label="Main" className="mx-auto max-w-5xl flex items-center gap-x-5 px-4 py-3 overflow-x-auto">
        <span className="font-display engraved text-ancient whitespace-nowrap mr-auto"><span aria-hidden="true">✦ </span>Mythic Levels</span>
        {links.map(([to, label]) => (
          <NavLink key={to} to={to}
            className={({ isActive }) => `relative text-sm whitespace-nowrap py-1 ${isActive ? 'text-ancient' : 'text-muted hover:text-ink'}`}>
            {({ isActive }) => (
              <>
                {label}
                {isActive && <motion.span layoutId="nav-underline" className="absolute inset-x-0 -bottom-0.5 h-px bg-ancient" />}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </header>
  )
}
