import { getGateById } from '@/data/catalog'

export const DEFAULT_GATE_THEME = {
  id: 'default',
  label: 'Hub · Obsidian & Gold',
  base: '#07070c',
  primary: 'rgba(212, 168, 75, 0.22)',
  secondary: 'rgba(79, 109, 154, 0.16)',
  accent: '#d4a84b',
}

const ARCANA_THEMES = {
  beast: {
    id: 'arcana-beast',
    label: 'Beast · Amber & Bronze',
    base: '#0b0705',
    primary: 'rgba(217, 119, 6, 0.22)',
    secondary: 'rgba(146, 64, 14, 0.17)',
    accent: '#d97706',
  },
  human: {
    id: 'arcana-human',
    label: 'Human · Deep Teal & Cyan',
    base: '#050a0b',
    primary: 'rgba(20, 184, 166, 0.20)',
    secondary: 'rgba(56, 189, 248, 0.16)',
    accent: '#14b8a6',
  },
  sage: {
    id: 'arcana-sage',
    label: 'Sage · Royal Violet & Gold',
    base: '#08060e',
    primary: 'rgba(139, 92, 246, 0.22)',
    secondary: 'rgba(234, 179, 8, 0.15)',
    accent: '#8b5cf6',
  },
}

const GATE_THEMES = {
  // Stage 2 · Observation (Goblin of Restless Desire): molten amber & burnt crimson
  'beast-02': {
    id: 'beast-02',
    label: 'Beast-02 · Molten Amber & Crimson',
    base: '#0c0705',
    primary: 'rgba(245, 158, 11, 0.24)',
    secondary: 'rgba(185, 28, 28, 0.18)',
    accent: '#f59e0b',
  },
  // Beast-05 (Fairy of Flighty Emotion): electric indigo & rose-violet
  'beast-05': {
    id: 'beast-05',
    label: 'Beast-05 · Electric Indigo & Rose',
    base: '#07060f',
    primary: 'rgba(99, 102, 241, 0.24)',
    secondary: 'rgba(232, 121, 249, 0.18)',
    accent: '#a78bfa',
  },
}

export const GATE_THEME_PRESETS = {
  default: DEFAULT_GATE_THEME,
  'beast-02': GATE_THEMES['beast-02'],
  'beast-05': GATE_THEMES['beast-05'],
  human: ARCANA_THEMES.human,
  sage: ARCANA_THEMES.sage,
}

export function resolveGateTheme(pathname = '/') {
  const clean = String(pathname || '/').replace(/^#/, '')
  const gateMatch = clean.match(/^\/(?:gate|ritual)\/([^/?#]+)/)
  if (gateMatch) {
    const gateId = gateMatch[1]
    if (GATE_THEMES[gateId]) return GATE_THEMES[gateId]
    const gate = getGateById(gateId)
    if (gate?.arcana && ARCANA_THEMES[gate.arcana]) {
      return { ...ARCANA_THEMES[gate.arcana], id: gateId }
    }
  }
  const arcanaMatch = clean.match(/^\/journey\/([^/?#]+)/)
  if (arcanaMatch && ARCANA_THEMES[arcanaMatch[1]]) {
    return ARCANA_THEMES[arcanaMatch[1]]
  }
  return DEFAULT_GATE_THEME
}

export function themeStyleVars(theme) {
  return {
    '--aura-base': theme.base || DEFAULT_GATE_THEME.base,
    '--aura-primary': theme.primary || DEFAULT_GATE_THEME.primary,
    '--aura-secondary': theme.secondary || DEFAULT_GATE_THEME.secondary,
    '--aura-accent': theme.accent || DEFAULT_GATE_THEME.accent,
  }
}
