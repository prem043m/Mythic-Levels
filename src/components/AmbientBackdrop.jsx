export default function AmbientBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="aura-theme-root pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      style={{ backgroundColor: 'var(--aura-base, #07070c)' }}
    >
      {/* Full-width top radial horizon glow behind the page header */}
      <div
        className="absolute inset-x-0 top-0 h-[420px]"
        style={{
          background: 'radial-gradient(ellipse 90% 60% at 50% -10%, var(--aura-primary), transparent 72%)',
        }}
      />

      {/* Subtle radial-masked grid near the top edge */}
      <div className="ambient-grid absolute inset-0" />

      {/* Drifting radial auras (GPU transform only) */}
      <div className="ambient-aura ambient-aura-mystic" />
      <div className="ambient-aura ambient-aura-ancient" />
      <div className="ambient-aura ambient-aura-cosmic" />

      {/* Fine inline SVG noise overlay to eliminate dark gradient banding */}
      <svg
        className="absolute inset-0 h-full w-full opacity-[0.03] mix-blend-overlay"
        xmlns="http://www.w3.org/2000/svg"
      >
        <filter id="mythic-ambient-noise">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.8"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
        <rect width="100%" height="100%" filter="url(#mythic-ambient-noise)" />
      </svg>

      {/* Soft edge vignette */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,transparent_38%,rgba(5,5,10,0.72)_100%)]" />
    </div>
  )
}
