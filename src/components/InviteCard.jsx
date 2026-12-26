import { useMemo, useState } from 'react'
import { useGameStore } from '@/store/useGameStore'
import { levelFromXp } from '@/services/progression/xp'
import { Btn } from '@/components/ui'
import { encodeQrMatrix } from '@/utils/qrSvg'

export function buildInviteLink(handleOrName) {
  const fallbackOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
  const rawBase = import.meta.env?.VITE_PUBLIC_APP_URL || fallbackOrigin
  const baseUrl = String(rawBase).replace(/\/$/, '')
  const slug = encodeURIComponent(
    String(handleOrName || 'seeker')
      .toLowerCase()
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9._-]/g, '') || 'seeker',
  )
  const inviteUrl = `${baseUrl}/#/?ref=${slug}`
  let shortLabel = inviteUrl
  try {
    shortLabel = `${new URL(baseUrl).host}/#/?ref=${slug}`
  } catch {
    shortLabel = inviteUrl
  }
  return { inviteUrl, shortLabel, slug }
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
  const { inviteUrl, shortLabel, slug } = buildInviteLink(auth?.username || seekerName)
  const inviteCode = `${slug.toUpperCase().slice(0, 10)}-GATE${currentGateNum}`
  const challengeText = `I'm on Gate ${currentGateNum} · Level ${level.level} (${completedGates} / 27 Gates) in MYTHIC LEVELS. Walk Gate ${currentGateNum} with me: ${inviteUrl}`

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
          title: `Walk Gate ${currentGateNum} with ${seekerName}`,
          text: challengeText,
          url: inviteUrl,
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
