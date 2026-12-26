const TIER_STYLES = {
  mythic: {
    label: 'MYTHIC',
    badge: 'border-purple-400/50 bg-purple-400/15 text-purple-200 shadow-[0_0_16px_rgba(192,132,252,0.22)]',
    bar: 'bg-purple-400',
  },
  gold: {
    label: 'GOLD',
    badge: 'border-amber-300/55 bg-amber-300/15 text-amber-200 shadow-[0_0_14px_rgba(252,211,77,0.2)]',
    bar: 'bg-amber-300',
  },
  silver: {
    label: 'SILVER',
    badge: 'border-slate-300/45 bg-slate-300/15 text-slate-200',
    bar: 'bg-slate-300',
  },
  bronze: {
    label: 'BRONZE',
    badge: 'border-orange-400/45 bg-orange-400/15 text-orange-200',
    bar: 'bg-orange-400',
  },
  none: {
    label: 'REVISE',
    badge: 'border-rose-400/45 bg-rose-400/15 text-rose-200',
    bar: 'bg-rose-400',
  },
}

const RUBRIC_LABELS = [
  ['specificity', 'Specificity 30%'],
  ['alignment', 'Alignment 25%'],
  ['honesty', 'Honesty 20%'],
  ['depth', 'Depth 25%'],
]

const RESOURCE_LABELS = {
  cp: 'CP',
  ap: 'AP',
  mp: 'MP',
  sp: 'SP',
  dp: 'DP',
  kp: 'KP',
}

function formatAttrName(key) {
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).trim()
}

export default function RewardBreakdown({ rubric, rewards = null, checkedBy = null, onDismiss = null }) {
  if (!rubric) return null

  const tierKey = rubric.verdict === 'revise' ? 'none' : (rubric.tier || 'silver')
  const style = TIER_STYLES[tierKey] || TIER_STYLES.silver
  const dimensions = rubric.dimensions || {}
  const feedback = rubric.feedback || {}
  const effectiveRewards = rewards || rubric.rewards || {}
  const xp = Number(effectiveRewards.xp ?? rubric.rewards?.xp ?? 0)
  const attrMap = effectiveRewards.attributes || rubric.rewards?.attributes || {}
  const resMap = effectiveRewards.resources || rubric.rewards?.resources || effectiveRewards

  const attrEntries = Object.entries(attrMap).filter(([, val]) => Number(val) > 0)
  const resEntries = Object.entries(RESOURCE_LABELS)
    .map(([key, abbr]) => [abbr, Number(resMap?.[key]) || 0])
    .filter(([, val]) => val > 0)

  const isRevise = tierKey === 'none'
  const overallScore = typeof rubric.overallScore === 'number' ? rubric.overallScore : 0
  const multiplier = Number(rubric.multiplier ?? (isRevise ? 0 : 1))
  const inferredBaseXp = rubric.baseXp ?? (multiplier > 0 && xp > 0 ? Math.round(xp / multiplier) : 20)
  const formulaLine = isRevise
    ? (overallScore < 45
        ? `Score ${overallScore}/100 → REVISE (0×) · Below 45 threshold — revise to earn XP`
        : `Score ${overallScore}/100 → REVISE (0×) · Needs more concrete detail before sealing`)
    : `Score ${overallScore}/100 → ${style.label} (${multiplier}×) · Base ${inferredBaseXp} XP × ${multiplier} = +${xp} XP`

  return (
    <section
      aria-label="Trial evaluation breakdown"
      className="rounded-xl border border-white/12 bg-[#0f0c16]/75 backdrop-blur-md p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] space-y-3.5"
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-mono font-semibold tracking-[0.14em] ${style.badge}`}>
              {style.label}
            </span>
            {checkedBy && (
              <span className="text-[11px] text-muted">
                · {checkedBy === 'semantic' ? 'Semantic review' : 'Structured check'}
              </span>
            )}
          </div>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-xs text-muted hover:text-ink transition-colors"
              aria-label="Dismiss evaluation breakdown"
            >
              Dismiss
            </button>
          )}
        </div>
        <p className="text-[11px] font-mono tabular-nums text-white/65 truncate" title={formulaLine}>
          {formulaLine}
        </p>
      </div>

      {/* 4 Mini Rubric Bars */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {RUBRIC_LABELS.map(([key, label]) => {
          const val = Math.max(0, Math.min(100, Math.round(Number(dimensions[key]) || 0)))
          return (
            <div key={key} className="rounded-lg border border-white/8 bg-white/[0.025] p-2">
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-muted">{label}</span>
                <span className="font-mono tabular-nums text-ink font-medium">{val}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
                  style={{ width: `${val}%` }}
                />
              </div>
            </div>
          )
        })}
      </div>

      {/* Dynamic Rewards Earned */}
      <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-xs">
        <span
          className={`rounded-md border px-2 py-0.5 font-semibold ${
            xp > 0
              ? 'border-amber-300/35 bg-amber-300/10 text-amber-200'
              : 'border-white/10 bg-white/[0.03] text-muted'
          }`}
        >
          {xp > 0 ? `+${xp} XP` : '0 XP'}
        </span>
        {attrEntries.map(([attr, val]) => (
          <span
            key={attr}
            className="rounded-md border border-emerald-400/25 bg-emerald-400/10 px-2 py-0.5 text-emerald-200"
          >
            +{val} {formatAttrName(attr)}
          </span>
        ))}
        {resEntries.map(([abbr, val]) => (
          <span
            key={abbr}
            className="rounded-md border border-sky-400/25 bg-sky-400/10 px-2 py-0.5 text-sky-200"
          >
            +{val} {abbr}
          </span>
        ))}
      </div>

      {/* Summary + Strengths / Missing */}
      {feedback.summary && (
        <p className="text-sm text-ink/90 leading-relaxed">{feedback.summary}</p>
      )}

      {(feedback.strengths?.length > 0 || feedback.missing?.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {feedback.strengths?.length > 0 && (
            <ul className="space-y-1 text-emerald-200/90">
              {feedback.strengths.map((item, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span aria-hidden="true" className="shrink-0">✓</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
          {feedback.missing?.length > 0 && (
            <ul className="space-y-1 text-amber-200/90">
              {feedback.missing.map((item, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span aria-hidden="true" className="shrink-0">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
