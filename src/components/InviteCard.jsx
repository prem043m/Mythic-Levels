import { useMemo, useState } from 'react'
import { useGameStore } from '@/store/useGameStore'
import { levelFromXp } from '@/services/progression/xp'
import { Btn } from '@/components/ui'
import { encodeQrMatrix } from '@/utils/qrSvg'

export function buildInviteLink(handleOrName) {
  const rawBase = import.meta.env?.VITE_PUBLIC_URL || 'https://mythic-levels.vercel.app'
  const baseUrl = String(rawBase).replace(/\/$/, '')
  const username = String(handleOrName || 'seeker').trim() || 'seeker'
  const slug = encodeURIComponent(
    username
      .toLowerCase()
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9._-]/g, '') || 'seeker',
  )
  const encodedUsername = encodeURIComponent(username)
  const inviteUrl = `${baseUrl}/?ref=${encodedUsername}#/`
  let shortLabel = inviteUrl
  try {
    shortLabel = `${new URL(baseUrl).host}/?ref=${encodedUsername}#/`
  } catch {
    shortLabel = inviteUrl
  }
  return { inviteUrl, shortLabel, slug, username }
}

function QrCodeSvg({ value }) {
  const matrix = useMemo(() => encodeQrMatrix(value), [value])
  const size = matrix.length
  return (
    <svg
      viewBox={`-2 -2 ${size + 4} ${size + 4}`}
      className="h-44 w-44 rounded-xl bg-white p-2"
      role="img"
      aria-label="QR code for invitation link"
    >
      {matrix.map((row, r) =>
        row.map((cell, c) =>
          cell ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#09090f" /> : null,
        ),
      )}
    </svg>
  )
}

export default function InviteCard() {
  const { game, auth } = useGameStore()
  const [copiedKey, setCopiedKey] = useState(null)
  const [showQr, setShowQr] = useState(false)

  const player = game?.player || {}
  const progress = game?.progress || {}
  const level = levelFromXp(player.xp || 0)
  const completedGates = Object.values(progress.gates || {}).filter((g) => g?.completedAt).length
  const currentGateNum = player.currentGate || 1
  const seekerName = player.name || auth?.username || 'Seeker'
  const { inviteUrl, shortLabel, slug, username } = buildInviteLink(auth?.username || seekerName)
  const inviteCode = `${slug.toUpperCase().slice(0, 10)}-GATE${currentGateNum}`
  const rankTitle = player.title || 'The Seeker'
  const challengeText = `I just unlocked Gate 1 on MYTHIC LEVELS (27 Gates total). Think you can beat my 7-day streak? Enter with my pass ${inviteCode}: ${inviteUrl}`
  const [shareCardStatus, setShareCardStatus] = useState('')

  const markCopied = (key) => {
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  const copyText = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text)
      markCopied(key)
    } catch {
      markCopied(key)
    }
  }

  const shareNative = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'MYTHIC LEVELS — The 27 Gates',
          text: challengeText,
        })
        return
      } catch {
        // Fall back to copying challenge text
      }
    }
    await copyText('share', challengeText)
  }

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(challengeText)}`
  const xHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(challengeText)}`

  const downloadShareCard = async () => {
    try {
      if (document.fonts?.ready) await document.fonts.ready
      const treeSvg = document.getElementById('yggdrasilSvg')
      if (!(treeSvg instanceof SVGSVGElement)) {
        throw new Error('The World Tree background is unavailable.')
      }

      const treeArt = treeSvg.cloneNode(true)
      treeArt.setAttribute('width', '720')
      treeArt.setAttribute('height', '462')
      treeArt.removeAttribute('class')
      const svgBlob = new Blob([new XMLSerializer().serializeToString(treeArt)], {
        type: 'image/svg+xml;charset=utf-8',
      })
      const svgUrl = URL.createObjectURL(svgBlob)
      const image = new Image()
      image.onload = () => {
        try {
          const canvas = document.createElement('canvas')
          canvas.width = 1200
          canvas.height = 630
          const context = canvas.getContext('2d')
          if (!context) throw new Error('Canvas is unavailable in this browser.')

          const theme = getComputedStyle(document.documentElement)
          const color = (token, fallback) => theme.getPropertyValue(token).trim() || fallback
          const obsidian = color('--color-obsidian', '#0d0b14')
          const surface = color('--color-surface-base', '#090812')
          const ancient = color('--color-ancient', '#c8a96b')
          const ancientDim = color('--color-ancient-dim', '#8a7344')
          const ink = color('--color-ink', '#ebe7dc')
          const muted = color('--color-muted', '#aba498')
          const hairline = color('--color-hairline', 'rgba(255,255,255,0.08)')
          const displayFont = color('--font-display', '"Cinzel", Georgia, serif')
          const bodyFont = color('--font-body', '"Source Sans 3", Arial, sans-serif')
          const monoFont = color('--font-mono', 'ui-monospace, monospace')
          const toRgba = (hex, alpha) => {
            const value = hex.replace('#', '')
            const parsed = Number.parseInt(value, 16)
            return `rgba(${(parsed >> 16) & 255}, ${(parsed >> 8) & 255}, ${parsed & 255}, ${alpha})`
          }

          const base = context.createLinearGradient(0, 0, 1200, 630)
          base.addColorStop(0, obsidian)
          base.addColorStop(1, surface)
          context.fillStyle = base
          context.fillRect(0, 0, canvas.width, canvas.height)
          const glow = context.createRadialGradient(600, 280, 12, 600, 300, 540)
          glow.addColorStop(0, toRgba(ancient, 0.14))
          glow.addColorStop(0.42, toRgba(ancient, 0.045))
          glow.addColorStop(1, toRgba(ancient, 0))
          context.fillStyle = glow
          context.fillRect(0, 0, canvas.width, canvas.height)

          context.globalAlpha = 0.23
          context.drawImage(image, 145, 24, 910, 584)
          context.globalAlpha = 1

          context.textAlign = 'center'
          context.textBaseline = 'alphabetic'
          context.font = `500 14px ${monoFont}`
          context.fillStyle = ancient
          context.fillText('MYTHIC LEVELS', 600, 86)
          context.strokeStyle = hairline
          context.lineWidth = 1
          context.beginPath()
          context.moveTo(96, 81)
          context.lineTo(430, 81)
          context.moveTo(770, 81)
          context.lineTo(1104, 81)
          context.stroke()

          context.fillStyle = ink
          context.font = `600 56px ${displayFont}`
          context.fillText('MASTER YOURSELF', 600, 220, 980)
          context.fillStyle = muted
          context.font = `400 20px ${bodyFont}`
          context.fillText('Turn daily reflection into lasting discipline, clarity, and real growth.', 600, 270, 1040)

          context.strokeStyle = hairline
          context.beginPath()
          context.moveTo(88, 402)
          context.lineTo(1112, 402)
          context.stroke()

          const footerColumns = [
            { label: 'INVITED BY', value: username },
            { label: 'LEVEL', value: `Lv ${level.level} · ${rankTitle}` },
            { label: 'GATES', value: `${completedGates} / 27` },
            { label: 'PASS', value: inviteCode },
          ]
          const columnWidth = 256
          footerColumns.forEach((item, index) => {
            const center = 88 + columnWidth * index + columnWidth / 2
            if (index > 0) {
              context.beginPath()
              context.moveTo(88 + columnWidth * index, 422)
              context.lineTo(88 + columnWidth * index, 492)
              context.stroke()
            }
            context.textAlign = 'center'
            context.font = `500 11px ${monoFont}`
            context.fillStyle = ancientDim
            context.fillText(item.label, center, 444)
            context.font = `500 17px ${monoFont}`
            context.fillStyle = index === 1 ? ancient : ink
            context.fillText(item.value, center, 478, 232)
          })

          context.fillStyle = muted
          context.font = `400 13px ${monoFont}`
          context.fillText(inviteUrl.split('#')[0].replace(/^https?:\/\//, ''), 600, 591)

          canvas.toBlob((blob) => {
            if (!blob) {
              setShareCardStatus('Could not create the share card image. Please try again.')
              return
            }
            try {
              const downloadUrl = URL.createObjectURL(blob)
              const link = document.createElement('a')
              link.href = downloadUrl
              link.download = 'mythic-levels-invitation.png'
              link.click()
              URL.revokeObjectURL(downloadUrl)
              setShareCardStatus('Share card downloaded as PNG.')
            } catch (error) {
              console.error('Unable to download invitation share card:', error)
              setShareCardStatus('Could not create the share card image. Please try again.')
            }
          }, 'image/png')
        } catch (error) {
          console.error('Unable to create invitation share card:', error)
          setShareCardStatus('Could not create the share card image. Please try again.')
        } finally {
          URL.revokeObjectURL(svgUrl)
        }
      }
      image.onerror = () => {
        URL.revokeObjectURL(svgUrl)
        console.error('Unable to load the World Tree artwork for the share card.')
        setShareCardStatus('Could not create the share card image. Please try again.')
      }
      image.src = svgUrl
    } catch (error) {
      console.error('Unable to create invitation share card:', error)
      setShareCardStatus('Could not create the share card image. Please try again.')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-6">
        {/* Left: Compact Identity & Challenge Hook */}
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-mono text-[10px] tracking-[0.2em] text-[#d4af37] uppercase">
            SEEKER’S PASS · CHALLENGE INVITE
          </p>
          <h3 className="font-display text-2xl text-white leading-snug">
            Walk Gate {currentGateNum} with {seekerName}
          </h3>
          <p className="text-sm text-muted max-w-prose">
            I’m at Level {level.level} ({completedGates} / 27 Gates). Start your run and see how far you get in 7 days.
          </p>
        </div>

        {/* Right: Instant Share Controls */}
        <div className="w-full md:w-auto md:min-w-[340px] space-y-2.5 shrink-0">
          {/* Invite Code Pill */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/12 bg-white/[0.03] px-3 py-2">
            <span className="font-mono text-xs font-semibold tracking-wider text-amber-200">{inviteCode}</span>
            <button
              type="button"
              onClick={() => copyText('code', inviteCode)}
              className="shrink-0 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 font-mono text-[11px] text-ink hover:border-amber-300/40 transition-colors"
            >
              {copiedKey === 'code' ? '✓ Copied' : 'Copy Code'}
            </button>
          </div>

          {/* Invite Link Pill */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/12 bg-white/[0.03] px-3 py-2">
            <span className="font-mono text-xs text-ink/85 truncate max-w-[230px]">{shortLabel}</span>
            <button
              type="button"
              onClick={() => copyText('link', inviteUrl)}
              className="shrink-0 rounded-lg border border-amber-300/35 bg-amber-300/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-200 hover:bg-amber-300/20 transition-colors"
            >
              {copiedKey === 'link' ? '✓ Copied' : 'Copy Link'}
            </button>
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Btn
              type="button"
              variant="ghost"
              className="min-h-0 py-2 px-3 text-xs border border-amber-300/40 bg-amber-300/10 text-amber-100 hover:bg-amber-300/20"
              onClick={downloadShareCard}
            >
              Download Share Card
            </Btn>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-medium text-ink hover:border-emerald-400/40 hover:text-emerald-200 transition-colors"
            >
              WhatsApp
            </a>
            <a
              href={xHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-medium text-ink hover:border-white/30 transition-colors"
            >
              X
            </a>
            <Btn type="button" variant="ghost" className="min-h-0 py-2 px-3 text-xs" onClick={shareNative}>
              {copiedKey === 'share' ? '✓ Copied' : 'Share'}
            </Btn>
            <Btn
              type="button"
              variant="ghost"
              aria-expanded={showQr}
              className="min-h-0 py-2 px-3 text-xs"
              onClick={() => setShowQr((v) => !v)}
            >
              {showQr ? 'Hide QR' : 'Show QR'}
            </Btn>
          </div>
          {shareCardStatus && <p role="status" className="text-xs text-amber-200">{shareCardStatus}</p>}
        </div>
      </div>

      {/* Inline / Popover Scannable QR Code */}
      {showQr && (
        <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-amber-300/25 bg-white/[0.03] p-4">
          <QrCodeSvg value={inviteUrl} />
          <div className="space-y-1 text-center sm:text-left min-w-0">
            <p className="font-display text-sm text-ink">Scan to accept the challenge</p>
            <p className="text-xs text-muted">Point any phone camera at this code to open your invite link directly.</p>
            <p className="font-mono text-[11px] text-amber-200/90 break-all pt-1">{inviteUrl}</p>
          </div>
        </div>
      )}
    </div>
  )
}
