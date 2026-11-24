import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import fs from 'node:fs'
import path from 'node:path'
import Dashboard from '@/pages/Dashboard'
import { useGameStore } from '@/store/useGameStore'
import { createInitialState } from '@/services/progression/engine'

// WCAG relative luminance helper
function relativeLuminance(rgb) {
  const [r, g, b] = rgb.map((val) => {
    const s = val / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// WCAG contrast ratio helper: (L1 + 0.05) / (L2 + 0.05) where L1 >= L2
function contrastRatio(rgb1, rgb2) {
  const l1 = relativeLuminance(rgb1)
  const l2 = relativeLuminance(rgb2)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '')
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

function mixRgb(fgRgb, bgRgb, fgWeight) {
  return [
    Math.round(fgRgb[0] * fgWeight + bgRgb[0] * (1 - fgWeight)),
    Math.round(fgRgb[1] * fgWeight + bgRgb[1] * (1 - fgWeight)),
    Math.round(fgRgb[2] * fgWeight + bgRgb[2] * (1 - fgWeight)),
  ]
}

function renderWithRouter(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('Arcana Atmosphere (B1 slice 4)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'))
    useGameStore.setState({ game: null, status: 'ready' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('applies the right atmosphere class and data-arcana for each arcanaId on the dashboard wrapper', () => {
    const arcanas = ['beast', 'human', 'sage']

    for (const arcana of arcanas) {
      const game = createInitialState({ name: `Test ${arcana}` })
      game.player.currentArcana = arcana
      game.player.currentGate = 1
      useGameStore.setState({ game, status: 'ready' })

      const { container, unmount } = renderWithRouter(<Dashboard />)
      const wrapper = container.querySelector('.arcana-atmosphere')

      expect(wrapper, `Expected .arcana-atmosphere wrapper for arcana ${arcana}`).toBeInTheDocument()
      expect(wrapper).toHaveClass(`arcana-${arcana}`)
      expect(wrapper).toHaveAttribute('data-arcana', arcana)

      // Ambient backdrop exists, is aria-hidden, and pointer-events none
      const backdrop = container.querySelector('.arcana-ambient-backdrop')
      expect(backdrop, 'Expected .arcana-ambient-backdrop to exist').toBeInTheDocument()
      expect(backdrop).toHaveAttribute('aria-hidden', 'true')

      unmount()
    }
  })

  it('verifies reduced-motion rule exists in CSS removing ambient animation and transforms', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css')
    const cssContent = fs.readFileSync(cssPath, 'utf8')

    expect(cssContent).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/)
    expect(cssContent).toMatch(/\.arcana-ambient-backdrop\s*\{[^}]*animation:\s*none\s*!important/)
    expect(cssContent).toMatch(/\.arcana-ambient-backdrop\s*\{[^}]*transform:\s*none\s*!important/)
  })

  describe('WCAG AA contrast calculations per Arcana', () => {
    const OBSIDIAN_RGB = hexToRgb('#0d0b14') // Surface base
    const INK_RGB = hexToRgb('#e8e4d9') // Body text / chip text
    const MUTED_RGB = hexToRgb('#9a9488') // Muted text
    const BUTTON_TEXT_RGB = hexToRgb('#160f08') // Mythic button text
    const BUTTON_HIGHLIGHT_RGB = hexToRgb('#e8c778') // Lightest point of button gradient
    const BUTTON_GOLD_RGB = hexToRgb('#c6a15b') // Darkest point of button gradient

    const ARCANA_PALETTES = {
      beast: {
        accent: hexToRgb('#ff6b35'), // Ember
      },
      human: {
        accent: hexToRgb('#c8a96b'), // Ancient
      },
      sage: {
        accent: hexToRgb('#4cc9f0'), // Cosmic
      },
    }

    Object.entries(ARCANA_PALETTES).forEach(([arcanaId, palette]) => {
      describe(`${arcanaId} Arcana contrast`, () => {
        // Surface tint: 5% accent mixed onto obsidian
        const surfaceRgb = mixRgb(palette.accent, OBSIDIAN_RGB, 0.05)

        it('body text meets WCAG AA (>= 4.5:1) against surface', () => {
          const ratio = contrastRatio(INK_RGB, surfaceRgb)
          expect(ratio).toBeGreaterThanOrEqual(4.5)
        })

        it('muted text meets WCAG AA (>= 4.5:1) against surface', () => {
          const ratio = contrastRatio(MUTED_RGB, surfaceRgb)
          expect(ratio).toBeGreaterThanOrEqual(4.5)
        })

        it('chip text meets WCAG AA (>= 4.5:1) on chip background (10% accent over surface)', () => {
          const chipBgRgb = mixRgb(palette.accent, surfaceRgb, 0.10)
          const ratio = contrastRatio(INK_RGB, chipBgRgb)
          expect(ratio).toBeGreaterThanOrEqual(4.5)
        })

        it('button text meets WCAG AA (>= 4.5:1) across button gradient endpoints', () => {
          const ratioLight = contrastRatio(BUTTON_TEXT_RGB, BUTTON_HIGHLIGHT_RGB)
          const ratioDark = contrastRatio(BUTTON_TEXT_RGB, BUTTON_GOLD_RGB)
          expect(ratioLight).toBeGreaterThanOrEqual(4.5)
          expect(ratioDark).toBeGreaterThanOrEqual(4.5)
        })

        it('focus ring meets WCAG UI component contrast (>= 3:1) against surface', () => {
          const ratio = contrastRatio(palette.accent, surfaceRgb)
          expect(ratio).toBeGreaterThanOrEqual(3.0)
        })
      })
    })
  })
})
