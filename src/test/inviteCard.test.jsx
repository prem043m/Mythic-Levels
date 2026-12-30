import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import InviteCard, { buildInviteLink } from '@/components/InviteCard'
import { createInitialState } from '@/services/progression/engine'
import { useGameStore } from '@/store/useGameStore'

let toBlobDescriptor
let createObjectUrlDescriptor
let revokeObjectUrlDescriptor

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (toBlobDescriptor) Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', toBlobDescriptor)
  else delete HTMLCanvasElement.prototype.toBlob
  if (createObjectUrlDescriptor) Object.defineProperty(URL, 'createObjectURL', createObjectUrlDescriptor)
  else delete URL.createObjectURL
  if (revokeObjectUrlDescriptor) Object.defineProperty(URL, 'revokeObjectURL', revokeObjectUrlDescriptor)
  else delete URL.revokeObjectURL
  toBlobDescriptor = null
  createObjectUrlDescriptor = null
  revokeObjectUrlDescriptor = null
})

describe('Seeker invitation', () => {
  beforeEach(() => {
    const game = createInitialState({ name: 'Seeker One' })
    game.player.xp = 200
    game.progress.gates = {
      'beast-01': { completedAt: '2026-01-01T00:00:00.000Z' },
    }
    useGameStore.setState({
      game,
      auth: { username: 'Seeker One' },
    })
  })

  it('creates a production-safe referral URL with the username before the app hash', () => {
    expect(buildInviteLink('Seeker One')).toMatchObject({
      inviteUrl: 'https://mythic-levels.vercel.app/?ref=Seeker%20One#/',
      shortLabel: 'mythic-levels.vercel.app/?ref=Seeker%20One#/',
      username: 'Seeker One',
    })
  })

  it('uses the challenge message for WhatsApp and X shares', () => {
    render(<InviteCard />)
    const challenge = 'I just unlocked Gate 1 on MYTHIC LEVELS (27 Gates total). Think you can beat my 7-day streak? Enter with my pass SEEKER-ONE-GATE1: https://mythic-levels.vercel.app/?ref=Seeker%20One#/'

    expect(screen.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toBe(
      `https://wa.me/?text=${encodeURIComponent(challenge)}`,
    )
    expect(screen.getByRole('link', { name: 'X' }).getAttribute('href')).toBe(
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(challenge)}`,
    )
  })

  it('downloads a PNG share card with the existing World Tree and live player stats', () => {
    const drawingContext = {
      fillRect: vi.fn(),
      fillText: vi.fn(),
      drawImage: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawingContext)
    toBlobDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob')
    createObjectUrlDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    revokeObjectUrlDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => callback(new Blob(['png'], { type: 'image/png' })))
    const createObjectUrl = vi.fn((blob) => blob.type.startsWith('image/svg+xml') ? 'blob:tree-art' : 'blob:share-card')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectUrl })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    class ImmediateImage {
      set src(value) {
        this.source = value
        this.onload()
      }
    }
    vi.stubGlobal('Image', ImmediateImage)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(
      <>
        <svg id="yggdrasilSvg" viewBox="0 0 720 462"><path d="existing-world-tree" /></svg>
        <InviteCard />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Download Share Card' }))

    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png')
    expect(drawingContext.drawImage).toHaveBeenCalled()
    expect(drawingContext.fillText).toHaveBeenCalledWith('MYTHIC LEVELS', 600, 86)
    expect(drawingContext.fillText).toHaveBeenCalledWith('MASTER YOURSELF', 600, 220, 980)
    expect(drawingContext.fillText).toHaveBeenCalledWith(
      'Turn daily reflection into lasting discipline, clarity, and real growth.',
      600,
      270,
      1040,
    )
    expect(drawingContext.fillText).toHaveBeenCalledWith('Seeker One', 216, 478, 232)
    expect(drawingContext.fillText).toHaveBeenCalledWith('Lv 2 · The Human', 472, 478, 232)
    expect(drawingContext.fillText).toHaveBeenCalledWith('1 / 27', 728, 478, 232)
    expect(drawingContext.fillText).toHaveBeenCalledWith('SEEKER-ONE-GATE1', 984, 478, 232)
    expect(drawingContext.fillText).toHaveBeenCalledWith('mythic-levels.vercel.app/?ref=Seeker%20One', 600, 591)
    expect(createObjectUrl.mock.calls[0][0].type).toBe('image/svg+xml;charset=utf-8')
    expect(clickSpy).toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Share card downloaded as PNG.')
  })
})
