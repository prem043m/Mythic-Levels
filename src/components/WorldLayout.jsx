import { useEffect, useState } from 'react'
import { NavLink, Link, Outlet, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { useGameStore } from '@/store/useGameStore'
import { levelFromXp } from '@/services/progression/xp'
import { getArcana, getGateById, getGateByPosition } from '@/data/catalog'
import { ATTRIBUTES } from '@/config/constants'
import { ROUTES } from '@/config/routes'
import { AnimatedNumber, Bar, StaggerGroup, StaggerItem } from '@/components/ui'
import { resolveGateTheme, themeStyleVars } from '@/lib/gateThemes'

const primary = [
  ['/dashboard', 'The World', 'Current state', '◈'],
  [ROUTES.journey, 'The Journey', 'Three Arcanas · 27 Gates', '✦'],
  [ROUTES.quests, 'The Quests', 'Daily practice', '◇'],
]
const inner = [
  ['/journal', 'The Chronicle', 'Journal', '▧'],
  ['/coach', 'The Guide', 'Wisdom on the path', '✧'],
  ['/analytics', 'The Records', 'Patterns and streaks', '◌'],
]

function NavGroup({ title, links, onNavigate }) {
  return (
    <div className="world-nav-group">
      <p className="world-nav-label">{title}</p>
      {links.map(([to, label, subtitle, glyph]) => (
        <NavLink key={to} to={to} title={label} onClick={onNavigate} className={({ isActive }) => `world-nav-item ${isActive ? 'is-active' : ''}`}>
          {({ isActive }) => (
            <>
              {isActive && (
                <motion.span
                  layoutId="world-nav-active"
                  aria-hidden="true"
                  transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                  style={{
                    borderLeftColor: 'var(--aura-accent)',
                    boxShadow: '0 0 16px color-mix(in srgb, var(--aura-accent) 22%, transparent)',
                  }}
                  className="pointer-events-none absolute inset-y-1 inset-x-0 border-l-2 bg-gradient-to-r from-white/[0.06] to-transparent"
                />
              )}
              <span className="world-nav-glyph relative" aria-hidden="true">{glyph}</span>
              <span className="relative"><strong>{label}</strong><small>{subtitle}</small></span>
            </>
          )}
        </NavLink>
      ))}
    </div>
  )
}

export function WorldSidebar({ open, onClose, collapsed, onToggleCollapse }) {
  return (
    <>
      {open && <button className="world-scrim md:hidden" aria-label="Close navigation" onClick={onClose} />}
      <aside className={`world-sidebar ${open ? 'is-open' : ''}`}>
        <div className="world-brand flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <span className="world-brand-mark shrink-0" aria-hidden="true">✦</span>
            {!collapsed && <span className="min-w-0"><strong>MYTHIC</strong><small>LEVELS</small></span>}
          </div>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              className="hidden md:inline-grid place-items-center w-7 h-7 rounded-md border border-white/10 bg-white/5 text-xs text-muted hover:text-ink hover:border-ancient/40 transition-colors shrink-0"
            >
              {collapsed ? '›' : '‹'}
            </button>
          )}
        </div>
        <NavGroup title="The World" links={primary} onNavigate={onClose} />
        <NavGroup title="The Inner Court" links={inner} onNavigate={onClose} />
      </aside>
    </>
  )
}

function headerContext(pathname) {
  if (pathname === '/dashboard' || pathname === '/') {
    return { kind: 'world', label: 'The World Chamber' }
  }
  if (pathname.startsWith('/gate/')) {
    const gateId = pathname.slice('/gate/'.length)
    const gate = getGateById(gateId)
    return {
      kind: 'crumb',
      parent: 'Journey',
      current: gate ? `Gate ${gate.gateNumber} · ${gate.name}` : 'Gate Chamber',
    }
  }
  if (pathname.startsWith('/journey/')) {
    const arcanaId = pathname.slice('/journey/'.length)
    const arcana = getArcana(arcanaId)
    return {
      kind: 'crumb',
      parent: 'Journey',
      current: arcana ? arcana.name : 'Arcana Realm',
    }
  }
  if (pathname === '/journey') return { kind: 'crumb', parent: 'World Tree', current: '27 Gates' }
  if (pathname === '/quests') return { kind: 'crumb', parent: 'Daily Practice', current: 'Active Quest Log' }
  if (pathname === '/journal') return { kind: 'crumb', parent: 'Inner Court', current: 'The Chronicle' }
  if (pathname === '/coach') return { kind: 'crumb', parent: 'Inner Court', current: 'The Guide' }
  if (pathname === '/analytics') return { kind: 'crumb', parent: 'Inner Court', current: 'The Records' }
  if (pathname === '/settings') return { kind: 'crumb', parent: 'Preferences', current: 'Settings' }
  if (pathname === '/diagnostics') return { kind: 'crumb', parent: 'System', current: 'Diagnostics' }
  if (pathname === '/profile') return { kind: 'crumb', parent: 'Seeker', current: 'Identity' }
  return null
}

function scrollToWorldSection(selector) {
  const el = document.querySelector(selector)
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

export function WorldHeader({ onMenu, onProfile, scrolled = false }) {
  const game = useGameStore((s) => s.game)
  const location = useLocation()
  const player = game?.player
  const level = player ? levelFromXp(player.xp) : null
  const currentGate = player ? getGateByPosition(player.currentArcana, player.currentGate) : null
  const arcanaLabel = player?.currentArcana
    ? `${player.currentArcana.charAt(0).toUpperCase()}${player.currentArcana.slice(1)}`
    : 'Beast'
  const context = headerContext(location.pathname)

  return (
    <header className={`world-header h-14 whitespace-nowrap backdrop-blur-md border-b border-white/8 ${scrolled ? 'is-scrolled' : 'is-at-top'}`}>
      <button className="world-menu md:hidden shrink-0" onClick={onMenu} aria-label="Open navigation">☰</button>

      {/* Left: Contextual breadcrumb or quick section jump pills */}
      <div className="hidden sm:flex items-center gap-2 min-w-0 overflow-hidden text-xs">
        {context?.kind === 'world' ? (
          <div className="flex items-center gap-1.5 text-muted">
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="rounded-md px-2 py-1 hover:bg-white/[0.05] hover:text-ink transition-colors"
            >
              Overview
            </button>
            <span aria-hidden="true" className="text-white/20">·</span>
            <button
              type="button"
              onClick={() => scrollToWorldSection('[aria-label="The Daily Observance"], main')}
              className="rounded-md px-2 py-1 hover:bg-white/[0.05] hover:text-ink transition-colors"
            >
              Active Gate
            </button>
            <span aria-hidden="true" className="text-white/20">·</span>
            <button
              type="button"
              onClick={() => scrollToWorldSection('[aria-label="The Three Paths"], main')}
              className="rounded-md px-2 py-1 hover:bg-white/[0.05] hover:text-ink transition-colors"
            >
              World Tree
            </button>
          </div>
        ) : context ? (
          <div className="flex items-center gap-1.5 min-w-0 text-muted">
            <span className="uppercase tracking-[0.16em] text-[10px]">{context.parent}</span>
            <span aria-hidden="true" className="text-white/25">/</span>
            <span className="text-ink/90 truncate">{context.current}</span>
          </div>
        ) : null}
      </div>

      <div className="world-header-spacer" />

      {/* Right: Active Gate pill, Settings icon button, Profile pill */}
      <div className="flex items-center gap-2 shrink-0">
        {currentGate && (
          <Link
            to={ROUTES.gate(currentGate.id)}
            title={`Open ${currentGate.name}`}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-amber-300/25 bg-amber-300/[0.07] px-3 py-1 font-mono tabular-nums text-xs text-amber-200 hover:border-amber-300/45 hover:bg-amber-300/15 transition-colors"
          >
            <span aria-hidden="true" className="text-[10px]">◉</span>
            <span>{arcanaLabel} · Gate {currentGate.gateNumber}</span>
          </Link>
        )}

        <Link
          to={ROUTES.settings}
          aria-label="Settings"
          title="Settings"
          className="inline-grid place-items-center w-8 h-8 rounded-lg border border-white/10 bg-white/[0.04] text-sm text-muted hover:text-ink hover:border-amber-300/35 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50"
        >
          <span aria-hidden="true">⚙</span>
        </Link>

        {player && level && (
          <Link
            to={ROUTES.profile}
            onClick={onProfile}
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-ink hover:border-amber-300/35 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50"
          >
            <span className="inline-grid place-items-center w-5 h-5 rounded-full bg-amber-300/15 text-amber-200 text-[11px]" aria-hidden="true">
              {player.avatar === 'lantern' ? '✦' : player.avatar === 'quill' ? '✐' : '◈'}
            </span>
            <span className="font-medium">{player.name}</span>
            <span className="font-mono tabular-nums text-muted">· Lv {level.level}</span>
          </Link>
        )}
      </div>
    </header>
  )
}

export function SeekerPanel() {
  const game = useGameStore((s) => s.game)
  const location = useLocation()
  const [collapsed, setCollapsed] = useState(false)
  if (!game) return null
  const { player, progress: gameProgress } = game
  const level = levelFromXp(player.xp)
  const progress = level.toNext ? level.intoLevel / level.toNext : 0
  const currentGate = getGateByPosition(player.currentArcana, player.currentGate)
  const arcanaLabel = player.currentArcana
    ? `${player.currentArcana.charAt(0).toUpperCase()}${player.currentArcana.slice(1)}`
    : 'Beast'
  const streakCurrent = typeof gameProgress?.streak === 'object'
    ? (gameProgress.streak?.current || 0)
    : (Number(gameProgress?.streak) || 0)
  const hideAttributes = location.pathname === '/analytics'

  const sortedAttrs = [...ATTRIBUTES].sort(
    (a, b) => (player.attributes?.[b.id] || 0) - (player.attributes?.[a.id] || 0),
  )
  const topStrengths = sortedAttrs.slice(0, 2)
  const focusGaps = [...sortedAttrs].reverse().slice(0, 2)

  return (
    <aside className={`seeker-panel min-w-0 ${collapsed ? 'is-collapsed' : ''}`}>
      <div className={`flex items-center ${collapsed ? 'justify-center' : 'justify-between'} mb-4`}>
        {!collapsed && <p className="world-eyebrow m-0">Seeker identity</p>}
        <button
          type="button"
          className="inline-grid place-items-center w-7 h-7 rounded-md border border-white/10 bg-white/5 text-xs text-muted hover:text-ink hover:border-ancient/40 transition-colors shrink-0"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? 'Expand seeker panel' : 'Collapse seeker panel'}
          aria-expanded={!collapsed}
        >
          {collapsed ? '‹' : '›'}
        </button>
      </div>
      {!collapsed && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="min-w-0">
        <div className="seeker-crest">✦</div>
        <h2 className="seeker-name">{player.name}</h2>
        <p className="seeker-title">
          Rank: {player.title}
          <span className="block text-[11px] text-ancient mt-0.5">
            Active Path: {getArcana(player.currentArcana)?.name || 'The Beast'}
          </span>
        </p>

        {/* Active Status Strip */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 font-mono tabular-nums text-[11px]">
          {currentGate && (
            <Link
              to={ROUTES.gate(currentGate.id)}
              className="rounded-full border border-amber-300/25 bg-amber-300/[0.08] px-2.5 py-0.5 text-amber-200 hover:border-amber-300/45 transition-colors"
            >
              {arcanaLabel} · Gate {currentGate.gateNumber}
            </Link>
          )}
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-muted">
            {streakCurrent}d streak
          </span>
        </div>

        <div className="seeker-level"><strong className="font-mono tabular-nums">LEVEL {level.level}</strong><span className="font-mono tabular-nums"><AnimatedNumber value={level.intoLevel} /> / <AnimatedNumber value={level.toNext} /> XP</span></div>
        <Bar value={progress} label="Experience progress" className="world-xp-bar" />

        {!hideAttributes && (
          <>
            <p className="world-eyebrow seeker-section-title">Strengths &amp; Focus</p>
            <StaggerGroup className="attribute-list space-y-2">
              {topStrengths.map((attribute) => {
                const val = player.attributes?.[attribute.id] || 0
                return (
                  <StaggerItem key={attribute.id} className="attribute-row">
                    <span className="truncate flex items-center gap-1.5">
                      <span>{attribute.label}</span>
                      <span className="text-[9px] uppercase tracking-wider text-emerald-300/80 border border-emerald-300/25 rounded px-1 py-0">
                        Peak
                      </span>
                    </span>
                    <strong><AnimatedNumber value={val} /></strong>
                  </StaggerItem>
                )
              })}
              {focusGaps.map((attribute) => {
                const val = player.attributes?.[attribute.id] || 0
                return (
                  <StaggerItem key={attribute.id} className="attribute-row">
                    <span className="truncate flex items-center gap-1.5">
                      <span>{attribute.label}</span>
                      <span className="text-[9px] uppercase tracking-wider text-amber-300/80 border border-amber-300/25 rounded px-1 py-0" title="Growth opportunity">
                        Focus
                      </span>
                    </span>
                    <strong><AnimatedNumber value={val} /></strong>
                  </StaggerItem>
                )
              })}
            </StaggerGroup>
          </>
        )}

        <div className="milestone-box space-y-1.5">
          <span className="block">Next Level</span>
          <div className="inline-flex items-baseline gap-1.5 font-mono tabular-nums text-lg font-semibold text-ink leading-tight">
            <AnimatedNumber value={level.toNext - level.intoLevel} />
            <span>XP</span>
          </div>
          <div className="text-[11px] text-muted">to Level {level.level + 1}</div>
          <div className="h-1 rounded-full bg-white/10 overflow-hidden pt-0" aria-hidden="true">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.round(progress * 100))}%`,
                backgroundColor: 'var(--aura-accent, var(--color-ancient))',
              }}
            />
          </div>
        </div>

        {/* Quick Action Footer */}
        <div className="mt-4">
          <Link
            to={currentGate ? ROUTES.gate(currentGate.id) : ROUTES.quests}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300/30 bg-amber-300/[0.08] px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-300/15 hover:border-amber-300/50 transition-colors"
          >
            {currentGate ? 'Open Current Gate →' : 'Start Daily Quest →'}
          </Link>
        </div>
      </motion.div>}
    </aside>
  )
}

const shelllessPaths = ['/ritual/', '/verify', '/forgot', '/reset', '/awakening']

function isShellless(pathname) {
  return shelllessPaths.some((path) => path.endsWith('/') ? pathname.startsWith(path) : pathname === path)
}

function isDense(pathname) {
  return pathname === '/settings' || pathname === '/quests' || pathname === '/journal' || pathname.startsWith('/ritual/')
}

const AURA_OVERRIDE_PATHS = {
  ember: '/gate/beast-02',
  jade: '/journey/human',
  celestial: '/journey/sage',
}

const GLASS_PRESETS = {
  solid: { bg: 'rgba(12, 12, 20, 0.92)', blur: '4px' },
  frosted: { bg: 'rgba(12, 12, 20, 0.62)', blur: '14px' },
  translucent: { bg: 'rgba(12, 12, 20, 0.36)', blur: '18px' },
}

export function WorldLayout({ children }) {
  const [menu, setMenu] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const gameSettings = useGameStore((s) => s.game?.settings)
  const location = useLocation()
  const auraOverride = gameSettings?.auraTheme && AURA_OVERRIDE_PATHS[gameSettings.auraTheme]
  const theme = resolveGateTheme(auraOverride || location.pathname)

  useEffect(() => {
    const root = document.documentElement
    const glass = GLASS_PRESETS[gameSettings?.glassTransparency] || GLASS_PRESETS.translucent
    root.style.setProperty('--panel-glass-bg', glass.bg)
    root.style.setProperty('--panel-glass-blur', glass.blur)
    root.dataset.density = gameSettings?.cardDensity || 'comfortable'
    root.dataset.motion = gameSettings?.motionMode || 'full'
    root.dataset.progressDisplay = gameSettings?.progressDisplay || 'both'
  }, [gameSettings?.glassTransparency, gameSettings?.cardDensity, gameSettings?.motionMode, gameSettings?.progressDisplay])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  if (isShellless(location.pathname)) return children || <Outlet />
  return (
    <div
      data-gate-theme={theme.id}
      style={location.pathname === '/diagnostics' ? undefined : themeStyleVars(theme)}
      className={`world-layout aura-theme-root ${collapsed ? 'sidebar-collapsed' : ''} ${isDense(location.pathname) ? 'is-dense' : ''}`}
    >
      <WorldSidebar open={menu} onClose={() => setMenu(false)} collapsed={collapsed} onToggleCollapse={() => setCollapsed((value) => !value)} />
      <div className="world-stage min-w-0">
        <WorldHeader onMenu={() => setMenu(true)} onProfile={() => setMenu(false)} scrolled={scrolled} />
        <main className="world-content min-w-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="min-w-0"
            >
              {children || <Outlet />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      {!isDense(location.pathname) && <SeekerPanel />}
      <nav className="world-bottom-nav" aria-label="Mobile navigation">
        <NavLink to="/dashboard"><span>◈</span>World</NavLink>
        <NavLink to={ROUTES.journey}><span>✦</span>Journey</NavLink>
        <NavLink to={ROUTES.quests}><span>◇</span>Quests</NavLink>
        <NavLink to="/profile"><span>♙</span>Player</NavLink>
      </nav>
    </div>
  )
}

export default WorldLayout
