import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ROUTES } from '@/config/routes'
import { GATE_STATUS_META } from '@/selectors/gateStatus'

function cubicBezier(p0, p1, p2, p3, t) {
  const mt = 1 - t
  const x =
    mt * mt * mt * p0.x +
    3 * mt * mt * t * p1.x +
    3 * mt * t * t * p2.x +
    t * t * t * p3.x
  const y =
    mt * mt * mt * p0.y +
    3 * mt * mt * t * p1.y +
    3 * mt * t * t * p2.y +
    t * t * t * p3.y
  return { x, y }
}

const ARCANA_META = {
  beast: {
    label: 'The Beast',
    subtitle: 'Ember · Instinct',
    color: '#e06045',
    glow: '#ffbe7d',
    borderClass: 'border-orange-500/35',
    countClass: 'text-orange-300',
    p0: { x: 348, y: 258 },
    p1: { x: 280, y: 232 },
    p2: { x: 184, y: 198 },
    p3: { x: 96, y: 132 },
  },
  human: {
    label: 'The Human',
    subtitle: 'Jade · Discipline',
    color: '#3db896',
    glow: '#a5f7db',
    borderClass: 'border-emerald-500/25',
    countClass: 'text-emerald-300/90',
    p0: { x: 360, y: 250 },
    p1: { x: 360, y: 198 },
    p2: { x: 360, y: 128 },
    p3: { x: 360, y: 64 },
  },
  sage: {
    label: 'The Sage',
    subtitle: 'Celestial · Wisdom',
    color: '#7c9cf5',
    glow: '#e4ecff',
    borderClass: 'border-indigo-400/25',
    countClass: 'text-indigo-300/90',
    p0: { x: 372, y: 258 },
    p1: { x: 440, y: 232 },
    p2: { x: 536, y: 198 },
    p3: { x: 624, y: 132 },
  },
}

export default function WorldTree({
  progress = {
    beast: { done: 0, total: 9, gates: [] },
    human: { done: 0, total: 9, gates: [] },
    sage: { done: 0, total: 9, gates: [] },
  },
  activeArcana = 'beast',
  showArcanaStrip = true,
  hideLabels = false,
  svgClassName = 'w-full h-auto block select-none',
  onSelectArcana,
}) {
  const navigate = useNavigate()
  const [tooltip, setTooltip] = useState(null)
  const [lockedToast, setLockedToast] = useState(null)

  const nodeGroups = useMemo(() => {
    return Object.entries(ARCANA_META).map(([key, meta]) => {
      const info = progress[key] || {}
      const gateList = Array.isArray(info.gates) ? info.gates : []
      const total = gateList.length || info.total || 9
      const completed = info.done ?? 0

      const nodes = Array.from({ length: total }, (_, i) => {
        const t = 0.12 + (i / Math.max(1, total - 1)) * 0.88
        const pt = cubicBezier(meta.p0, meta.p1, meta.p2, meta.p3, t)
        const g = gateList[i]
        const status = g?.status || (g?.active ? 'current' : g?.completed ? 'completed' : 'locked')
        const isDone = status === 'completed' || status === 'mastered'
        const isActive = status === 'current'
        const isMastered = status === 'mastered'
        const unlocked = status !== 'locked'
        const prevGateName = i > 0 ? (gateList[i - 1]?.name || `Gate ${i}`) : 'the previous Arcana Gate'
        return {
          index: i + 1,
          id: g?.id || `${key}-0${i + 1}`,
          name: g?.name || `${meta.label} Gate ${i + 1}`,
          mastery: g?.mastery ?? (isDone ? 1 : 0),
          status,
          isDone,
          isActive,
          isMastered,
          unlocked,
          unlockHint: i > 0 ? `Complete Gate ${i} (${prevGateName}) first to unlock.` : 'Complete the previous Arcana’s final Gate first to unlock.',
          x: pt.x,
          y: pt.y,
        }
      })

      return { key, meta, completed, total, nodes }
    })
  }, [progress])

  const handleSelectArcana = (arcanaId) => {
    if (onSelectArcana) onSelectArcana(arcanaId)
    else navigate(ROUTES.realm(arcanaId))
  }

  const handleSelectNode = (arcanaId, node) => {
    if (node.status === 'locked') {
      setLockedToast(node.unlockHint)
      setTimeout(() => setLockedToast(null), 3000)
      return
    }
    if (node.id) navigate(ROUTES.gate(node.id))
    else handleSelectArcana(arcanaId)
  }

  return (
    <div className="relative w-full select-none">
      <style>{`
        @keyframes spinSlow {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes archShimmer {
          from { stroke-dashoffset: 120; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes horizonPulse {
          0%, 100% { opacity: 0.24; transform: scaleX(0.98); }
          50% { opacity: 0.62; transform: scaleX(1.03); }
        }
        @keyframes pulseBeacon {
          0%, 100% { transform: scale(1); opacity: 0.82; }
          50% { transform: scale(2.0); opacity: 0; }
        }
        @keyframes sapFlowFast {
          from { stroke-dashoffset: 240; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes sapFlowSoft {
          from { stroke-dashoffset: 320; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes moteDrift {
          0% { transform: translateY(0px); opacity: 0; }
          25% { opacity: 0.78; }
          75% { opacity: 0.42; }
          100% { transform: translateY(-30px); opacity: 0; }
        }
        @keyframes twinkle {
          0%, 100% { opacity: 0.28; transform: scale(0.88); }
          50% { opacity: 1; transform: scale(1.28); }
        }
        @keyframes crownBreathe {
          0%, 100% { opacity: 0.74; }
          50% { opacity: 1; }
        }
        @keyframes rayBreathe {
          0%, 100% { opacity: 0.38; transform: scaleY(0.92); }
          50% { opacity: 0.88; transform: scaleY(1.08); }
        }
        @keyframes tagGlowEmber {
          0%, 100% { filter: drop-shadow(0 0 4px rgba(224, 96, 69, 0.45)); }
          50% { filter: drop-shadow(0 0 12px rgba(255, 166, 97, 0.92)); }
        }
        @keyframes tagGlowJade {
          0%, 100% { filter: drop-shadow(0 0 4px rgba(61, 184, 150, 0.42)); }
          50% { filter: drop-shadow(0 0 12px rgba(143, 242, 208, 0.92)); }
        }
        @keyframes tagGlowCelestial {
          0%, 100% { filter: drop-shadow(0 0 4px rgba(124, 156, 245, 0.45)); }
          50% { filter: drop-shadow(0 0 12px rgba(210, 226, 255, 0.92)); }
        }
        @keyframes tagGlowGold {
          0%, 100% { filter: drop-shadow(0 0 5px rgba(235, 208, 138, 0.45)); }
          50% { filter: drop-shadow(0 0 14px rgba(255, 236, 179, 0.95)); }
        }
        .astrolabe-outer { transform-origin: 360px 190px; animation: spinSlow 110s linear infinite; }
        .astrolabe-spin { transform-origin: 360px 190px; animation: spinSlow 70s linear infinite; }
        .astrolabe-spin-rev { transform-origin: 360px 190px; animation: spinSlow 95s linear infinite reverse; }
        .arch-flow { stroke-dasharray: 8 10; animation: archShimmer 16s linear infinite; }
        .horizon-wave { transform-box: fill-box; transform-origin: center; animation: horizonPulse 4.8s ease-in-out infinite; }
        .beacon-ring { transform-box: fill-box; transform-origin: center; animation: pulseBeacon 2.3s ease-out infinite; }
        .sap-pulse-active { stroke-dasharray: 28 212; animation: sapFlowFast 3.6s linear infinite; }
        .sap-pulse-soft { stroke-dasharray: 18 302; animation: sapFlowSoft 7.5s linear infinite; }
        .mote { animation: moteDrift 5.8s ease-in-out infinite; }
        .star-twinkle { transform-box: fill-box; transform-origin: center; animation: twinkle 4.2s ease-in-out infinite; }
        .canopy-breathe { animation: crownBreathe 6.5s ease-in-out infinite; }
        .zenith-rays { transform-origin: 360px 38px; animation: rayBreathe 4.5s ease-in-out infinite; }
        .tag-ember { animation: tagGlowEmber 3.4s ease-in-out infinite; }
        .tag-jade { animation: tagGlowJade 3.8s ease-in-out infinite 0.6s; }
        .tag-celestial { animation: tagGlowCelestial 3.6s ease-in-out infinite 1.2s; }
        .tag-origin { animation: tagGlowGold 3.2s ease-in-out infinite; }
        .gate-node { cursor: pointer; transition: transform 0.2s ease, filter 0.2s ease; transform-box: fill-box; transform-origin: center; }
        .gate-node:hover { transform: scale(1.48); filter: drop-shadow(0 0 8px rgba(245, 226, 181, 0.98)); }
        @media (prefers-reduced-motion: reduce) {
          .astrolabe-outer, .astrolabe-spin, .astrolabe-spin-rev, .arch-flow,
          .horizon-wave, .beacon-ring, .sap-pulse-active, .sap-pulse-soft,
          .mote, .star-twinkle, .canopy-breathe, .zenith-rays,
          .tag-ember, .tag-jade, .tag-celestial, .tag-origin {
            animation: none !important;
          }
        }
      `}</style>

      {/* Floating Tooltip */}
      {(lockedToast || tooltip) && (
        <div
          role="status"
          className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-black/85 border border-amber-300/40 text-[11px] text-ink backdrop-blur-md whitespace-nowrap"
        >
          {lockedToast || tooltip}
        </div>
      )}

      <svg
        id="yggdrasilSvg"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 720 462"
        className={svgClassName}
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="yg-aura-zenith" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#f7e7ba" stopOpacity="0.46" />
            <stop offset="38%" stopColor="#d9b563" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#d9b563" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="yg-aura-ember" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#e06045" stopOpacity="0.16" />
            <stop offset="55%" stopColor="#e06045" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#e06045" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="yg-aura-jade" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#3db896" stopOpacity="0.15" />
            <stop offset="55%" stopColor="#3db896" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#3db896" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="yg-aura-celestial" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#7c9cf5" stopOpacity="0.17" />
            <stop offset="55%" stopColor="#7c9cf5" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#7c9cf5" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="yg-aura-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#f5e2b5" stopOpacity="0.44" />
            <stop offset="50%" stopColor="#c49a45" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#c49a45" stopOpacity="0" />
          </radialGradient>

          <linearGradient id="yg-trunk-grad" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#3d2c1b" />
            <stop offset="28%" stopColor="#8b6534" />
            <stop offset="58%" stopColor="#d4ad63" />
            <stop offset="100%" stopColor="#f5e2b5" />
          </linearGradient>
          <linearGradient id="yg-trunk-shadow" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#19131c" />
            <stop offset="50%" stopColor="#2c2224" />
            <stop offset="100%" stopColor="#533d28" />
          </linearGradient>
          <linearGradient id="yg-root-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#c89e4c" stopOpacity="0.95" />
            <stop offset="48%" stopColor="#6e4e26" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#2b1f16" stopOpacity="0.10" />
          </linearGradient>

          <linearGradient id="yg-beast-grad" x1="100%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#d9b563" />
            <stop offset="45%" stopColor="#e06045" />
            <stop offset="100%" stopColor="#ffaa6b" />
          </linearGradient>
          <linearGradient id="yg-human-grad" x1="50%" y1="100%" x2="50%" y2="0%">
            <stop offset="0%" stopColor="#d9b563" />
            <stop offset="45%" stopColor="#3db896" />
            <stop offset="100%" stopColor="#a5f7db" />
          </linearGradient>
          <linearGradient id="yg-sage-grad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#d9b563" />
            <stop offset="45%" stopColor="#7c9cf5" />
            <stop offset="100%" stopColor="#e4ecff" />
          </linearGradient>

          <radialGradient id="yg-leaf-ember" cx="50%" cy="60%" r="58%">
            <stop offset="0%" stopColor="#ff9957" stopOpacity="0.17" />
            <stop offset="55%" stopColor="#e06045" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#661d14" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="yg-leaf-jade" cx="50%" cy="60%" r="58%">
            <stop offset="0%" stopColor="#9cf5d6" stopOpacity="0.16" />
            <stop offset="55%" stopColor="#3db896" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#0d3d31" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="yg-leaf-celestial" cx="50%" cy="60%" r="58%">
            <stop offset="0%" stopColor="#dce7ff" stopOpacity="0.17" />
            <stop offset="55%" stopColor="#7c9cf5" stopOpacity="0.09" />
            <stop offset="100%" stopColor="#1b2654" stopOpacity="0" />
          </radialGradient>

          <filter id="yg-glow-soft" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.5" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        {/* Layer 1: Cosmic Sky Vault & Upper Nebula Auras */}
        <g id="yg-heavens">
          <ellipse cx="360" cy="48" rx="235" ry="72" fill="url(#yg-aura-zenith)" />
          <ellipse cx="182" cy="182" rx="175" ry="135" fill="url(#yg-aura-ember)" />
          <ellipse cx="360" cy="130" rx="170" ry="125" fill="url(#yg-aura-jade)" />
          <ellipse cx="538" cy="182" rx="175" ry="135" fill="url(#yg-aura-celestial)" />
          <ellipse cx="360" cy="244" rx="100" ry="90" fill="url(#yg-aura-core)" opacity="0.54" />
          <ellipse cx="360" cy="368" rx="150" ry="48" fill="url(#yg-aura-core)" opacity="0.56" />

          <path d="M 52 252 A 308 228 0 0 1 668 252" fill="none" stroke="rgba(235,208,138,0.20)" strokeWidth="1" />
          <path d="M 88 236 A 272 198 0 0 1 632 236" fill="none" stroke="rgba(235,208,138,0.26)" strokeWidth="1" className="arch-flow" />

          <g stroke="rgba(235,208,138,0.18)" strokeWidth="0.75" fill="none" className="arch-flow">
            <path d="M 96 72 L 138 52 L 178 68 L 214 42" />
            <path d="M 624 72 L 582 52 L 542 68 L 506 42" />
          </g>
          <g id="yg-stars">
            <circle cx="96" cy="72" r="1.6" fill="#ffbe85" className="star-twinkle" style={{ animationDelay: '0.2s' }} />
            <circle cx="138" cy="52" r="2.1" fill="#f5e2b5" className="star-twinkle" style={{ animationDelay: '1.4s' }} />
            <circle cx="178" cy="68" r="1.5" fill="#ff9f6b" className="star-twinkle" style={{ animationDelay: '2.6s' }} />
            <circle cx="214" cy="42" r="2.0" fill="#f5e2b5" className="star-twinkle" style={{ animationDelay: '0.9s' }} />
            <circle cx="268" cy="28" r="1.4" fill="#9cf5d6" className="star-twinkle" style={{ animationDelay: '3.1s' }} />
            <circle cx="452" cy="28" r="1.4" fill="#b8cbff" className="star-twinkle" style={{ animationDelay: '1.8s' }} />
            <circle cx="506" cy="42" r="2.0" fill="#f5e2b5" className="star-twinkle" style={{ animationDelay: '2.2s' }} />
            <circle cx="542" cy="68" r="1.5" fill="#9fb6ff" className="star-twinkle" style={{ animationDelay: '0.5s' }} />
            <circle cx="582" cy="52" r="2.1" fill="#f5e2b5" className="star-twinkle" style={{ animationDelay: '3.4s' }} />
            <circle cx="624" cy="72" r="1.6" fill="#dce6ff" className="star-twinkle" style={{ animationDelay: '1.1s' }} />
          </g>
        </g>

        {/* Layer 2: Multi-Ring Animated Astrolabe & Zenith Sun-Moon Crown */}
        <g id="yg-astrolabe" opacity="0.88">
          <g className="astrolabe-outer">
            <circle cx="360" cy="190" r="176" fill="none" stroke="rgba(217,181,99,0.20)" strokeWidth="0.9" strokeDasharray="1 13" />
            <circle cx="360" cy="14" r="2" fill="#ebd08a" opacity="0.7" />
            <circle cx="536" cy="190" r="2" fill="#7c9cf5" opacity="0.7" />
            <circle cx="184" cy="190" r="2" fill="#e06045" opacity="0.7" />
            <circle cx="360" cy="366" r="2" fill="#3db896" opacity="0.6" />
          </g>
          <g className="astrolabe-spin">
            <circle cx="360" cy="190" r="150" fill="none" stroke="rgba(235,208,138,0.28)" strokeWidth="0.95" strokeDasharray="4 10" />
            <circle cx="360" cy="40" r="2.6" fill="#fff0c9" filter="url(#yg-glow-soft)" />
            <circle cx="490" cy="265" r="2.4" fill="#9fb6ff" filter="url(#yg-glow-soft)" />
            <circle cx="230" cy="265" r="2.4" fill="#ff9f6b" filter="url(#yg-glow-soft)" />
          </g>
          <g className="astrolabe-spin-rev">
            <circle cx="360" cy="190" r="106" fill="none" stroke="rgba(235,208,138,0.26)" strokeWidth="0.9" strokeDasharray="18 10 2 10" />
            <circle cx="360" cy="84" r="1.9" fill="#9cf5d6" />
            <circle cx="360" cy="296" r="1.9" fill="#f5e2b5" />
          </g>

          <g className="zenith-rays" stroke="#f5e2b5" strokeLinecap="round">
            <line x1="360" y1="6" x2="360" y2="26" strokeWidth="1.3" />
            <line x1="328" y1="18" x2="342" y2="32" strokeWidth="1" />
            <line x1="392" y1="18" x2="378" y2="32" strokeWidth="1" />
            <line x1="302" y1="36" x2="320" y2="44" strokeWidth="0.85" />
            <line x1="418" y1="36" x2="400" y2="44" strokeWidth="0.85" />
          </g>
          <path d="M 332 42 A 28 24 0 0 0 388 42 A 30 28 0 0 1 332 42 Z" fill="rgba(245,226,181,0.28)" stroke="#ebd08a" strokeWidth="0.95" />
          <path d="M 360 22 L 362.8 32.2 L 373 35 L 362.8 37.8 L 360 48 L 357.2 37.8 L 347 35 L 357.2 32.2 Z" fill="#fff4d6" filter="url(#yg-glow-soft)" />

          <ellipse cx="360" cy="392" rx="198" ry="18" fill="none" stroke="rgba(217,181,99,0.28)" strokeWidth="0.95" className="horizon-wave" />
          <ellipse cx="360" cy="392" rx="128" ry="11" fill="none" stroke="rgba(235,208,138,0.34)" strokeWidth="0.9" strokeDasharray="4 7" className="arch-flow" />
          <line x1="360" y1="12" x2="360" y2="410" stroke="rgba(245,226,181,0.12)" strokeWidth="0.9" strokeDasharray="3 8" className="arch-flow" />
        </g>

        {/* Layer 3: Full Soaring Canopy Foliage Clouds */}
        <g id="yg-foliage" className="canopy-breathe">
          <path d="M 162 128 C 186 72, 268 48, 360 46 C 452 48, 534 72, 558 128 C 520 144, 444 128, 360 124 C 276 128, 200 144, 162 128 Z" fill="url(#yg-leaf-jade)" opacity="0.58" />
          <path d="M 78 218 C 52 182, 72 122, 128 112 C 154 80, 212 80, 240 116 C 276 116, 294 160, 268 200 C 246 230, 184 232, 146 226 C 114 232, 92 230, 78 218 Z" fill="url(#yg-leaf-ember)" />
          <path d="M 106 188 C 92 150, 130 112, 174 122 C 204 104, 246 122, 244 158 C 242 192, 194 206, 146 200 Z" fill="none" stroke="rgba(255,152,96,0.20)" strokeWidth="0.9" />
          <path d="M 248 138 C 232 86, 282 48, 336 52 C 350 32, 370 32, 384 52 C 438 48, 488 86, 472 138 C 454 172, 404 186, 360 182 C 316 186, 266 172, 248 138 Z" fill="url(#yg-leaf-jade)" />
          <path d="M 282 126 C 276 86, 318 60, 360 62 C 402 60, 444 86, 438 126 C 428 152, 392 162, 360 160 C 328 162, 292 152, 282 126 Z" fill="none" stroke="rgba(143,242,208,0.22)" strokeWidth="0.9" />
          <path d="M 452 200 C 426 160, 444 116, 480 116 C 508 80, 566 80, 592 112 C 648 122, 668 182, 642 218 C 628 230, 606 232, 574 226 C 536 232, 474 230, 452 200 Z" fill="url(#yg-leaf-celestial)" />
          <path d="M 476 158 C 474 122, 516 104, 546 122 C 590 112, 628 150, 614 188 C 574 200, 526 206, 476 158 Z" fill="none" stroke="rgba(180,202,255,0.20)" strokeWidth="0.9" />
        </g>

        {/* Layer 4: Ancient Intertwined Root System */}
        <g id="yg-roots" fill="none" strokeLinecap="round">
          <path d="M 332 358 C 308 382, 256 390, 192 414 C 168 422, 144 426, 120 426" stroke="url(#yg-root-grad)" strokeWidth="9" />
          <path d="M 338 362 C 314 394, 272 412, 222 430" stroke="url(#yg-root-grad)" strokeWidth="5" />
          <path d="M 346 368 C 334 400, 304 420, 278 436" stroke="url(#yg-root-grad)" strokeWidth="3.2" />
          <path d="M 388 358 C 412 382, 464 390, 528 414 C 552 422, 576 426, 600 426" stroke="url(#yg-root-grad)" strokeWidth="9" />
          <path d="M 382 362 C 406 394, 448 412, 498 430" stroke="url(#yg-root-grad)" strokeWidth="5" />
          <path d="M 374 368 C 386 400, 416 420, 442 436" stroke="url(#yg-root-grad)" strokeWidth="3.2" />
          <path d="M 358 366 C 350 396, 356 416, 344 438" stroke="url(#yg-root-grad)" strokeWidth="4.2" />
          <path d="M 364 366 C 372 396, 366 416, 378 438" stroke="url(#yg-root-grad)" strokeWidth="3.8" />
          <path d="M 336 360 C 304 384, 248 394, 176 418" stroke="#d9b563" strokeOpacity="0.45" strokeWidth="1.2" />
          <path d="M 384 360 C 416 384, 472 394, 544 418" stroke="#d9b563" strokeOpacity="0.45" strokeWidth="1.2" />
          <path d="M 360 360 C 358 392, 362 410, 360 436" stroke="#f5e2b5" strokeOpacity="0.35" strokeWidth="1.1" />
        </g>

        {/* Layer 5: Sculpted Braided Trunk */}
        <g id="yg-trunk">
          <path
            d="M 318 372 C 334 336, 336 294, 334 264 C 331 240, 314 228, 294 218 C 318 222, 338 232, 348 248 C 352 220, 350 190, 348 162 C 356 176, 364 176, 372 162 C 370 190, 368 220, 372 248 C 382 232, 402 222, 426 218 C 406 228, 389 240, 386 264 C 384 294, 386 336, 402 372 C 378 364, 342 364, 318 372 Z"
            fill="url(#yg-trunk-shadow)"
            stroke="rgba(217,181,99,0.30)"
            strokeWidth="1"
          />
          <path d="M 332 368 C 352 328, 340 292, 352 256 C 362 226, 352 190, 360 150" fill="none" stroke="url(#yg-trunk-grad)" strokeWidth="6.5" strokeLinecap="round" opacity="0.90" />
          <path d="M 388 368 C 368 328, 380 292, 368 256 C 358 226, 368 190, 360 150" fill="none" stroke="url(#yg-trunk-grad)" strokeWidth="5.5" strokeLinecap="round" opacity="0.84" />
          <path d="M 360 364 C 356 318, 364 276, 360 232 C 358 200, 360 172, 360 150" fill="none" stroke="#f5e2b5" strokeWidth="1.5" strokeOpacity="0.78" filter="url(#yg-glow-soft)" />
        </g>

        {/* Layer 6: Connected Main Branches & Mathematically Welded Sub-Branches */}
        <g id="yg-branches" fill="none" strokeLinecap="round" opacity="0.82">
          <path d="M 348 258 C 280 232, 184 198, 96 132" stroke="rgba(224,96,69,0.14)" strokeWidth="6" />
          <path id="yg-branch-beast-main" d="M 348 258 C 280 232, 184 198, 96 132" stroke="url(#yg-beast-grad)" strokeWidth="2.4" />
          <path d="M 299.4 239.4 C 276 200, 250 156, 224 108" stroke="url(#yg-beast-grad)" strokeWidth="1.8" opacity="0.58" />
          <path d="M 245.0 217.0 C 224 176, 198 138, 168 106" stroke="url(#yg-beast-grad)" strokeWidth="1.6" opacity="0.52" />
          <path d="M 187.1 189.2 C 166 208, 144 216, 122 214" stroke="#e06045" strokeWidth="1.25" opacity="0.45" />
          <path d="M 144.1 164.7 C 132 136, 122 114, 112 94" stroke="#ffaa6b" strokeWidth="1.2" opacity="0.45" />

          <path d="M 360 250 C 360 198, 360 128, 360 64" stroke="rgba(61,184,150,0.13)" strokeWidth="5.8" />
          <path id="yg-branch-human-main" d="M 360 250 C 360 198, 360 128, 360 64" stroke="url(#yg-human-grad)" strokeWidth="2.3" />
          <path d="M 360.0 189.8 C 328 164, 294 128, 266 86" stroke="url(#yg-human-grad)" strokeWidth="1.7" opacity="0.54" />
          <path d="M 360.0 189.8 C 392 164, 426 128, 454 86" stroke="url(#yg-human-grad)" strokeWidth="1.7" opacity="0.54" />
          <path d="M 360.0 126.5 C 334 104, 316 82, 306 58" stroke="#8ff2d0" strokeWidth="1.3" opacity="0.48" />
          <path d="M 360.0 126.5 C 386 104, 404 82, 414 58" stroke="#8ff2d0" strokeWidth="1.3" opacity="0.48" />

          <path d="M 372 258 C 440 232, 536 198, 624 132" stroke="rgba(124,156,245,0.14)" strokeWidth="6" />
          <path id="yg-branch-sage-main" d="M 372 258 C 440 232, 536 198, 624 132" stroke="url(#yg-sage-grad)" strokeWidth="2.4" />
          <path d="M 420.6 239.4 C 444 200, 470 156, 496 108" stroke="url(#yg-sage-grad)" strokeWidth="1.8" opacity="0.58" />
          <path d="M 475.0 217.0 C 496 176, 522 138, 552 106" stroke="url(#yg-sage-grad)" strokeWidth="1.6" opacity="0.52" />
          <path d="M 532.9 189.2 C 554 208, 576 216, 598 214" stroke="#7c9cf5" strokeWidth="1.25" opacity="0.45" />
          <path d="M 575.9 164.7 C 588 136, 598 114, 608 94" stroke="#dce6ff" strokeWidth="1.2" opacity="0.45" />

          <path d="M 358 364 C 350 322, 356 282, 348 258 C 280 232, 184 198, 96 132" stroke="#ffe19e" strokeWidth="2.2" opacity="0.72" filter="url(#yg-glow-soft)" className="sap-pulse-active" />
          <path d="M 360 364 C 360 310, 360 278, 360 250 C 360 198, 360 128, 360 64" stroke="#a5f7db" strokeWidth="1.4" opacity="0.42" filter="url(#yg-glow-soft)" className="sap-pulse-soft" style={{ animationDelay: '1.8s' }} />
          <path d="M 362 364 C 370 322, 364 282, 372 258 C 440 232, 536 198, 624 132" stroke="#d6e2ff" strokeWidth="1.4" opacity="0.42" filter="url(#yg-glow-soft)" className="sap-pulse-soft" style={{ animationDelay: '3.8s' }} />
        </g>

        {/* Layer 7: Heart of Origin Seal & ORIGIN Cartouche */}
        <g id="yg-origin-seal" className="tag-origin">
          <circle cx="360" cy="362" r="15" fill="rgba(217,181,99,0.12)" stroke="rgba(245,226,181,0.58)" strokeWidth="1.1" />
          <path d="M 360 351 L 362.8 359.2 L 371 362 L 362.8 364.8 L 360 373 L 357.2 364.8 L 349 362 L 357.2 359.2 Z" fill="#fff1cc" filter="url(#yg-glow-soft)" />
          {!hideLabels && (
            <>
              <text x="360" y="429" textAnchor="middle" fill="#ffefc6" fontFamily="'Cinzel', 'Trajan Pro', Georgia, serif" fontSize="12.5" fontWeight="500" letterSpacing="7.5">ORIGIN</text>
              <path d="M 314 436 L 348 436 M 372 436 L 406 436" stroke="#ebd08a" strokeOpacity="0.52" strokeWidth="0.7" strokeLinecap="round" />
              <path d="M 360 433.5 L 362.2 436 L 360 438.5 L 357.8 436 Z" fill="#f5e2b5" opacity="0.75" />
            </>
          )}
        </g>

        {/* Layer 8: Drifting Sacred Motes */}
        <g id="yg-motes">
          <circle cx="144" cy="148" r="1.7" fill="#ff9f63" className="mote" style={{ animationDelay: '0s' }} />
          <circle cx="206" cy="118" r="1.3" fill="#f5e2b5" className="mote" style={{ animationDelay: '1.8s' }} />
          <circle cx="118" cy="196" r="1.4" fill="#e06045" className="mote" style={{ animationDelay: '3.2s' }} />
          <circle cx="314" cy="86" r="1.5" fill="#8ff2d0" className="mote" style={{ animationDelay: '0.9s' }} />
          <circle cx="404" cy="74" r="1.4" fill="#f5e2b5" className="mote" style={{ animationDelay: '2.6s' }} />
          <circle cx="514" cy="118" r="1.5" fill="#b4c8ff" className="mote" style={{ animationDelay: '1.4s' }} />
          <circle cx="582" cy="148" r="1.7" fill="#dce6ff" className="mote" style={{ animationDelay: '3.9s' }} />
          <circle cx="468" cy="182" r="1.2" fill="#7c9cf5" className="mote" style={{ animationDelay: '4.5s' }} />
        </g>

        {/* Layer 9: Dynamic 27 Gate Nodes */}
        <g id="yg-nodes">
          {nodeGroups.map(({ key, meta, nodes }) =>
            nodes.map((node) => {
              const statusLabel = node.status === 'current'
                ? 'You are here'
                : node.status === 'locked'
                  ? node.unlockHint
                  : GATE_STATUS_META[node.status]?.label || node.status
              return (
                <g
                  key={node.id}
                  className="gate-node"
                  style={{ cursor: node.status === 'locked' ? 'not-allowed' : 'pointer' }}
                  onMouseEnter={() => setTooltip(`${meta.label} · Gate ${node.index}: ${node.name} (${statusLabel})`)}
                  onMouseLeave={() => setTooltip(null)}
                  onClick={() => handleSelectNode(key, node)}
                >
                  {node.isActive && (
                    <>
                      <circle cx={node.x} cy={node.y} r={11} fill="none" stroke="#ebd08a" strokeWidth={1.8} className="beacon-ring" />
                      <circle cx={node.x} cy={node.y} r={8.5} fill="none" stroke="#fde68a" strokeWidth={1} opacity={0.75} />
                    </>
                  )}
                  {node.isMastered && (
                    <polygon
                      points={`${node.x},${node.y - 8} ${node.x + 8},${node.y} ${node.x},${node.y + 8} ${node.x - 8},${node.y}`}
                      fill="none"
                      stroke="#fde68a"
                      strokeWidth={1.4}
                      filter="url(#yg-glow-soft)"
                    />
                  )}
                  {(node.isDone || node.isActive) && (
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={node.isActive ? 9 : 6.5}
                      fill={node.isActive ? '#ebd08a' : node.isMastered ? '#fde68a' : meta.color}
                      opacity={node.isActive ? 0.24 : 0.2}
                      filter="url(#yg-glow-soft)"
                    />
                  )}
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={node.isActive ? 5.6 : node.isMastered ? 4.8 : 3.8}
                    fill={node.isActive ? '#f5e2b5' : node.isMastered ? '#fde68a' : node.isDone ? meta.glow : '#14111b'}
                    stroke={node.isMastered ? '#fde68a' : node.status === 'locked' ? 'rgba(255,255,255,0.22)' : meta.color}
                    strokeDasharray={node.status === 'locked' ? '2 2' : undefined}
                    strokeOpacity={node.isDone || node.isActive || node.status === 'available' ? 1 : 0.5}
                    strokeWidth={node.isActive ? 2.2 : 1.4}
                  />
                </g>
              )
            })
          )}
        </g>

        {/* Layer 10: Floating Mythic Engraved Inscriptions */}
        {!hideLabels && (
          <g fontFamily="'Cinzel', 'Trajan Pro', Georgia, serif" fontWeight="500" textAnchor="middle">
            <g className="tag-ember" style={{ cursor: 'pointer' }} onClick={() => handleSelectArcana('beast')}>
              <text x="95" y="111" fill="#ffd5b0" fontSize="12.5" letterSpacing="5.8">BEAST</text>
              <path d="M 60 118 L 88 118 M 102 118 L 130 118" stroke="#ff9f63" strokeOpacity="0.55" strokeWidth="0.65" strokeLinecap="round" />
              <path d="M 95 115.8 L 97 118 L 95 120.2 L 93 118 Z" fill="#ffba85" opacity="0.82" />
            </g>
            <g className="tag-jade" style={{ cursor: 'pointer' }} onClick={() => handleSelectArcana('human')}>
              <text x="360" y="59" fill="#d4ffef" fontSize="12.5" letterSpacing="6.2">HUMAN</text>
              <path d="M 322 66 L 352 66 M 368 66 L 398 66" stroke="#8ff2d0" strokeOpacity="0.55" strokeWidth="0.65" strokeLinecap="round" />
              <path d="M 360 63.8 L 362 66 L 360 68.2 L 358 66 Z" fill="#a8fce0" opacity="0.82" />
            </g>
            <g className="tag-celestial" style={{ cursor: 'pointer' }} onClick={() => handleSelectArcana('sage')}>
              <text x="625" y="111" fill="#e2ebff" fontSize="12.5" letterSpacing="6.2">SAGE</text>
              <path d="M 592 118 L 618 118 M 632 118 L 658 118" stroke="#a6bfff" strokeOpacity="0.55" strokeWidth="0.65" strokeLinecap="round" />
              <path d="M 625 115.8 L 627 118 L 625 120.2 L 623 118 Z" fill="#cedbff" opacity="0.82" />
            </g>
          </g>
        )}
      </svg>

      {showArcanaStrip && (
        <div className="grid grid-cols-3 gap-3 mt-3 pt-3 border-t border-white/10">
          {nodeGroups.map(({ key, meta, completed, total }) => {
            const isCurrent = activeArcana === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleSelectArcana(key)}
                className={`rounded-xl bg-black/40 border p-3 text-center transition-colors hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-cosmic ${
                  isCurrent ? meta.borderClass : 'border-white/10'
                }`}
              >
                <div className="font-display text-xs tracking-[0.22em] uppercase text-ink">
                  {meta.label.replace(/^The\s+/, '')}
                </div>
                <div className="text-[10px] text-muted mt-0.5">{meta.subtitle}</div>
                <div className={`text-xs font-mono tabular-nums font-semibold mt-1.5 ${meta.countClass}`}>
                  {completed} / {total}
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
