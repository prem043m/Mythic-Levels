import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useGameStore } from '@/store/useGameStore'
import { ATTRIBUTES, AVATARS } from '@/config/constants'
import { getGateById } from '@/data/catalog'
import { ACHIEVEMENTS } from '@/data/achievements'
import { Panel, H, Btn, AnimatedNumber } from '@/components/ui'
import {
  AttributeBulletBar,
  AttributeRadarChart,
  FocusSparkline,
  GateWaffleGrid,
  ResourceLollipopChart,
  StreakMilestonePath,
} from '@/components/AnalyticsCharts'
import { levelFromXp } from '@/services/progression/xp'
import { GateEmblem } from '@/components/ProgressionIdentity'

const PATHWAY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'beast', label: 'Beast' },
  { id: 'human', label: 'Human' },
  { id: 'god', label: 'God' },
  { id: 'personal', label: 'Personal Notes' },
]

const PATHWAY_LABELS = {
  beast: 'Beast',
  human: 'Human',
  god: 'God',
  personal: 'Personal Notes',
}

const TIER_RANK = { mythic: 4, gold: 3, silver: 2, bronze: 1 }

const TIER_PILL_TONES = {
  mythic: 'border-purple-400/45 bg-purple-400/15 text-purple-200',
  gold: 'border-amber-300/50 bg-amber-300/15 text-amber-200',
  silver: 'border-slate-300/40 bg-slate-300/15 text-slate-200',
  bronze: 'border-orange-400/40 bg-orange-400/15 text-orange-200',
}

function resolvePathway(entry) {
  if (!entry?.gateId) return 'personal'
  const raw = String(entry.pathway || entry.gateId.split('-')[0] || '').toLowerCase()
  if (raw === 'beast') return 'beast'
  if (raw === 'human') return 'human'
  if (raw === 'sage' || raw === 'god') return 'god'
  return 'personal'
}

export function Journal() {
  const { game, addReflection, removeReflection } = useGameStore()
  const [t, setT] = useState('')
  const [pathwayFilter, setPathwayFilter] = useState('all')

  const storedList = Array.isArray(game.progress.reflections) ? game.progress.reflections : []
  const gateBackfill = Object.entries(game.progress.gates || {}).flatMap(([gateId, rec]) => {
    const gate = getGateById(gateId)
    return Object.entries(rec?.days || {})
      .filter(([, entry]) => entry?.completedAt && entry?.reflection)
      .map(([dayNum, entry]) => ({
        id: `gate-${gateId}-day-${dayNum}`,
        gateId,
        questId: `${gateId}-day-${dayNum}`,
        pathway: gate?.arcana || gateId.split('-')[0],
        gateTitle: gate?.name || gateId,
        stage: Number(dayNum),
        tier: entry.semanticEvaluation?.tier || null,
        overallScore: entry.semanticEvaluation?.overallScore ?? null,
        text: entry.reflection,
        at: entry.completedAt,
        dateKey: entry.completedDate || String(entry.completedAt).slice(0, 10),
        derivedFromGate: true,
      }))
  })

  // Normalize & deduplicate across stored reflections and gate backfill
  const dedupedList = (() => {
    const byKey = new Map()
    for (const raw of [...storedList, ...gateBackfill]) {
      if (!raw || !raw.text) continue
      const gateObj = raw.gateId ? getGateById(raw.gateId) : null
      const stageMatch = typeof raw.questId === 'string' ? raw.questId.match(/-day-(\d+)$/) : null
      const stageNum = raw.stage ?? (stageMatch ? Number(stageMatch[1]) : null)
      const gateDayEval = raw.gateId && stageNum
        ? game.progress.gates?.[raw.gateId]?.days?.[stageNum]?.semanticEvaluation
        : null
      const normalized = {
        ...raw,
        pathway: resolvePathway(raw),
        gateTitle: raw.gateTitle || gateObj?.name || (raw.gateId || 'Personal Notes'),
        stage: stageNum,
        tier: raw.tier || gateDayEval?.tier || null,
        overallScore: raw.overallScore ?? gateDayEval?.overallScore ?? null,
      }
      const normText = String(normalized.text).trim().toLowerCase()
      const textKey = `${normalized.dateKey || ''}::${normalized.gateId || 'personal'}::${normText}`
      const existing = byKey.get(textKey)
      if (!existing) {
        byKey.set(textKey, normalized)
      } else {
        // Prefer the entry with tier/score or non-derived id
        const existingRank = (existing.tier ? 2 : 0) + (existing.derivedFromGate ? 0 : 1)
        const nextRank = (normalized.tier ? 2 : 0) + (normalized.derivedFromGate ? 0 : 1)
        if (nextRank > existingRank) {
          byKey.set(textKey, { ...existing, ...normalized, id: existing.derivedFromGate ? normalized.id : existing.id })
        }
      }
    }
    return [...byKey.values()].sort((a, b) => {
      const ka = String(a.at || a.dateKey || '')
      const kb = String(b.at || b.dateKey || '')
      return kb.localeCompare(ka)
    })
  })()

  const filteredList = pathwayFilter === 'all'
    ? dedupedList
    : dedupedList.filter((item) => item.pathway === pathwayFilter)

  // Group by Gate (or Personal Notes), newest activity first
  const gateGroups = (() => {
    const groups = new Map()
    for (const item of filteredList) {
      const groupKey = item.gateId || 'personal'
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          key: groupKey,
          gateId: item.gateId || null,
          pathway: item.pathway,
          title: item.gateId ? item.gateTitle : 'Personal Notes',
          entries: [],
          latestAt: String(item.at || item.dateKey || ''),
          highestTier: null,
        })
      }
      const group = groups.get(groupKey)
      group.entries.push(item)
      const tKey = String(item.at || item.dateKey || '')
      if (tKey.localeCompare(group.latestAt) > 0) group.latestAt = tKey
      const tRank = TIER_RANK[String(item.tier || '').toLowerCase()] || 0
      const curRank = TIER_RANK[String(group.highestTier || '').toLowerCase()] || 0
      if (tRank > curRank) group.highestTier = String(item.tier).toLowerCase()
    }
    return [...groups.values()].sort((a, b) => b.latestAt.localeCompare(a.latestAt))
  })()

  return (
    <div className="space-y-4">
      <Panel>
        <H>New reflection</H>
        <textarea aria-label="Reflection" className="w-full rounded-lg bg-obsidian-2 border border-ancient-dim/40 p-2" rows={3} value={t} onChange={(e) => setT(e.target.value)} />
        <Btn
          className="mt-2"
          disabled={t.trim().length < 12}
          onClick={() => {
            addReflection(t, game.player.currentArcana + '-' + String(game.player.currentGate).padStart(2, '0'))
            setT('')
          }}
        >
          Save
        </Btn>
      </Panel>

      {/* Pathway Filter Bar */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter chronicle by pathway">
        {PATHWAY_FILTERS.map((tab) => {
          const active = pathwayFilter === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setPathwayFilter(tab.id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? 'border-[var(--aura-accent)]/50 bg-[var(--aura-accent)]/15 text-[var(--aura-accent)]'
                  : 'border-white/10 bg-white/[0.03] text-muted hover:text-ink hover:border-white/20'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {gateGroups.length === 0 && (
        <p className="text-muted text-sm">No reflections yet. Quest reflections you write appear in each Gate’s record.</p>
      )}

      <div className="space-y-3">
        {gateGroups.map((group) => {
          const highestTierKey = group.highestTier
          const highestTone = highestTierKey ? TIER_PILL_TONES[highestTierKey] : null
          return (
            <Panel key={group.key} className="bg-[#0f0c16]/75 border-white/10 p-0 overflow-hidden">
              <details open className="group">
                <summary className="cursor-pointer select-none list-none px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {group.gateId && <GateEmblem gateId={group.gateId} size="tiny" state="completed" />}
                    <span className="rounded-md border border-white/12 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted shrink-0">
                      {PATHWAY_LABELS[group.pathway] || 'Pathway'}
                    </span>
                    <span className="font-display text-sm sm:text-base text-ink truncate">
                      {PATHWAY_LABELS[group.pathway]} · {group.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs font-mono tabular-nums">
                    <span className="text-muted">
                      {group.entries.length} {group.entries.length === 1 ? 'entry' : 'entries'}
                    </span>
                    {highestTierKey && highestTone && (
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${highestTone}`}>
                        {highestTierKey.toUpperCase()}
                      </span>
                    )}
                    <span aria-hidden="true" className="text-muted text-xs">▾</span>
                  </div>
                </summary>

                <ul className="divide-y divide-white/8 border-t border-white/8 px-5">
                  {group.entries.map((r) => {
                    const tierKey = r.tier && r.tier !== 'none' ? String(r.tier).toLowerCase() : null
                    const tierTone = tierKey ? TIER_PILL_TONES[tierKey] : null
                    return (
                      <li key={r.id} className="py-3.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                            <span className="text-muted">{r.dateKey}</span>
                            {r.stage ? (
                              <span className="rounded border border-white/12 bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-ink">
                                Stage {r.stage}
                              </span>
                            ) : null}
                            {tierKey && tierTone && (
                              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tierTone}`}>
                                {tierKey.toUpperCase()}{typeof r.overallScore === 'number' ? ` · ${r.overallScore}/100` : ''}
                              </span>
                            )}
                          </div>
                          {!r.derivedFromGate && (
                            <Btn
                              variant="ghost"
                              className="px-2.5 py-1 min-h-0 text-xs"
                              onClick={() => {
                                if (confirm('Delete this reflection?')) removeReflection(r.id)
                              }}
                            >
                              Delete
                            </Btn>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap text-sm text-ink/90 leading-relaxed">{r.text}</p>
                      </li>
                    )
                  })}
                </ul>
              </details>
            </Panel>
          )
        })}
      </div>
    </div>
  )
}

const ATTRIBUTE_TIERS = [
  {
    id: 'mind',
    title: 'Mind',
    subtitle: 'Clarity, insight & perspective',
    ids: ['awareness', 'knowledge', 'perspective'],
  },
  {
    id: 'will',
    title: 'Will',
    subtitle: 'Attention, resolve & steadiness',
    ids: ['focus', 'discipline', 'emotionalBalance'],
  },
  {
    id: 'heart',
    title: 'Heart',
    subtitle: 'Expression, presence & wisdom',
    ids: ['communication', 'connection', 'wisdom'],
  },
]

const ATTRIBUTE_HINTS = {
  focus: 'Earned in focused practice stages, timed quests, and sustained rituals.',
  discipline: 'Earned by keeping commitments, daily plans, and finishing hard stages.',
  awareness: 'Earned through observation stages and noticing triggers before reacting.',
  knowledge: 'Earned in study quests, reading the Guide, and reflective synthesis.',
  communication: 'Earned in listening practices and clear, honest expression stages.',
  emotionalBalance: 'Earned by meeting urges and emotional turbulence without acting out.',
  perspective: 'Earned in re-framing challenges and integration stages.',
  connection: 'Earned in social, empathy, and service-oriented practices.',
  wisdom: 'Earned through deep integration trials and completed Gate mastery.',
}

const RESOURCE_META = [
  { key: 'mp', abbr: 'MP', name: 'Mental Points', color: '#38bdf8' },
  { key: 'sp', abbr: 'SP', name: 'Soul Points', color: '#a78bfa' },
  { key: 'ap', abbr: 'AP', name: 'Awareness Points', color: '#f59e0b' },
  { key: 'dp', abbr: 'DP', name: 'Discipline Points', color: '#34d399' },
  { key: 'kp', abbr: 'KP', name: 'Knowledge Points', color: '#60a5fa' },
  { key: 'cp', abbr: 'CP', name: 'Connection Points', color: '#f472b6' },
]

export function Analytics() {
  const game = useGameStore((s) => s.game)
  const ledgerHistory = useGameStore((s) => s.ledgerHistory)
  const { player, progress } = game
  const level = levelFromXp(player.xp || 0)
  const streakCurrent = typeof progress.streak === 'object' ? (progress.streak?.current || 0) : (Number(progress.streak) || 0)
  const streakBest = typeof progress.streak === 'object' ? (progress.streak?.best || 0) : 0

  const stageEvalEntries = Object.entries(progress.gates || {}).flatMap(([gateId, rec]) =>
    Object.entries(rec?.days || {})
      .filter(([, entry]) => entry?.completedAt && entry?.semanticEvaluation)
      .map(([dayNum, entry]) => ({
        id: `${gateId}-day-${dayNum}`,
        entryType: 'STAGE_REWARD',
        gateId,
        questId: `Stage ${dayNum}`,
        xp: entry.semanticEvaluation?.rubric?.rewards?.xp ?? 0,
        tier: entry.semanticEvaluation?.tier || null,
        overallScore: entry.semanticEvaluation?.overallScore ?? null,
        checkedBy: entry.semanticEvaluation?.checkedBy || 'keywords',
        createdAt: entry.completedAt,
      })),
  )

  const recentRecords = (Array.isArray(ledgerHistory) && ledgerHistory.length > 0
    ? ledgerHistory.filter((item) => item.entryType === 'STAGE_REWARD')
    : stageEvalEntries
  )
    .slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 8)

  const tierCounts = recentRecords.reduce((acc, row) => {
    const t = String(row.tier || '').toLowerCase()
    if (t === 'mythic' || t === 'gold' || t === 'silver' || t === 'bronze') {
      acc[t] += 1
    }
    return acc
  }, { mythic: 0, gold: 0, silver: 0, bronze: 0 })
  const lowestTwoIds = new Set(
    [...ATTRIBUTES]
      .sort((a, b) => (player.attributes?.[a.id] || 0) - (player.attributes?.[b.id] || 0))
      .slice(0, 2)
      .map((a) => a.id),
  )

  return (
    <div className="space-y-4 min-w-0">
      {/* Top Hero Summary Strip (4 compact KPI cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Panel className="p-4 min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Level &amp; Rank</p>
          <p className="mt-1 font-display text-lg text-ink">
            Lv <span className="font-mono tabular-nums">{level.level}</span> · {player.title || 'Seeker'}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xs text-muted">
            <AnimatedNumber value={level.intoLevel} /> / <AnimatedNumber value={level.toNext} /> XP
          </p>
        </Panel>
        <Panel className="p-4 min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Quests Cleared</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-ink">
            <AnimatedNumber value={progress.questsCompleted || 0} />
          </p>
          <p className="mt-1 text-xs text-muted">Verified stages &amp; trials</p>
        </Panel>
        <Panel className="p-4 min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Total Focus Time</p>
          <div className="mt-1 flex items-end justify-between gap-2">
            <p className="font-mono tabular-nums text-2xl font-semibold text-ink leading-none">
              <AnimatedNumber value={progress.practiceMinutes || 0} /> <span className="text-sm font-normal text-muted">min</span>
            </p>
            <div className="w-24 shrink-0">
              <FocusSparkline events={progress.events} practiceMinutes={progress.practiceMinutes} />
            </div>
          </div>
          <p className="mt-1.5 font-mono tabular-nums text-xs text-muted">
            Longest: {progress.longestFocusMinutes || 0} min
          </p>
        </Panel>
        <Panel className="p-4 min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Active Streak</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-amber-200 leading-none">
            <AnimatedNumber value={streakCurrent} /> <span className="text-sm font-normal text-muted">days</span>
          </p>
          <StreakMilestonePath current={streakCurrent} target={7} />
          <p className="mt-1 font-mono tabular-nums text-[11px] text-muted">
            {streakBest > 0 ? `Best: ${streakBest} days` : '7-day milestone'}
          </p>
        </Panel>
      </div>

      {/* Middle Row: 9-Axis Radar Profile + Attribute Bullet Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="min-w-0 flex flex-col justify-between">
          <H>Attribute Radar</H>
          <AttributeRadarChart attributes={ATTRIBUTES} values={player.attributes} />
        </Panel>

        <Panel className="min-w-0">
          <H>Attributes</H>
          <div className="space-y-4">
            {ATTRIBUTE_TIERS.map((tier) => (
              <div key={tier.id} className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-display text-xs uppercase tracking-[0.16em] text-ancient">{tier.title}</h3>
                  <span className="text-[11px] text-muted">{tier.subtitle}</span>
                </div>
                <ul className="space-y-2">
                  {tier.ids.map((id) => {
                    const attr = ATTRIBUTES.find((a) => a.id === id)
                    if (!attr) return null
                    const val = player.attributes?.[id] || 0
                    const isFocus = val === 0 || lowestTwoIds.has(id)
                    return (
                      <li key={id} title={ATTRIBUTE_HINTS[id] || ''} className="space-y-1 cursor-help">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span className="text-ink truncate">{attr.label}</span>
                            {isFocus && (
                              <span className="rounded border border-amber-300/30 bg-amber-300/10 px-1 py-0 font-mono text-[9px] uppercase tracking-wider text-amber-200">
                                FOCUS
                              </span>
                            )}
                          </span>
                          <span className="font-mono tabular-nums text-muted shrink-0">
                            <strong className="text-ink">{val}</strong>/100
                          </span>
                        </div>
                        <AttributeBulletBar label={attr.label} value={val} />
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Bottom Row: Resource Lollipop Chart + 27-Gate Waffle Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="min-w-0">
          <H>Resources</H>
          <ResourceLollipopChart resources={RESOURCE_META} player={player} />
        </Panel>

        <Panel className="min-w-0">
          <H>27-Gate Mastery Map</H>
          <GateWaffleGrid game={game} />
        </Panel>
      </div>

      {/* Trial Performance & Tier History */}
      <Panel className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <H className="mb-0">Trial Performance &amp; Tier History</H>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            {[
              ['mythic', 'MYTHIC', 'border-purple-400/40 bg-purple-400/10 text-purple-200'],
              ['gold', 'GOLD', 'border-amber-300/45 bg-amber-300/10 text-amber-200'],
              ['silver', 'SILVER', 'border-slate-300/35 bg-slate-300/10 text-slate-200'],
              ['bronze', 'BRONZE', 'border-orange-400/35 bg-orange-400/10 text-orange-200'],
            ].map(([key, label, tone]) => (
              <span key={key} className={`rounded-full border px-2 py-0.5 tabular-nums ${tone}`}>
                {label} {tierCounts[key]}
              </span>
            ))}
          </div>
        </div>

        {recentRecords.length === 0 ? (
          <p className="text-xs text-muted">Complete a Gate stage to record your tier history and XP ledger.</p>
        ) : (
          <ul className="divide-y divide-white/8 text-xs">
            {recentRecords.map((row) => {
              const gateName = row.gateId ? (getGateById(row.gateId)?.name || row.gateId) : 'Trial'
              const tierLabel = row.tier && row.tier !== 'none' ? row.tier.toUpperCase() : 'SEALED'
              const dateLabel = row.createdAt ? String(row.createdAt).slice(0, 10) : ''
              return (
                <li key={row.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-medium text-ink">{gateName}</span>
                    {row.questId && <span className="text-muted"> · {row.questId}</span>}
                    {dateLabel && <span className="text-muted font-mono ml-2">{dateLabel}</span>}
                  </div>
                  <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                    <span className="rounded border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[11px] text-ink">
                      {tierLabel}{typeof row.overallScore === 'number' ? ` · ${row.overallScore}/100` : ''}
                    </span>
                    <span className="text-amber-200 font-semibold">+{row.xp} XP</span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
    </div>
  )
}

export function Profile() {
  const { game, updateProfile } = useGameStore()
  const [achievementFilter, setAchievementFilter] = useState('all')
  const [editingProfile, setEditingProfile] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftGoal, setDraftGoal] = useState('')

  const { player, settings } = game
  const { level } = levelFromXp(player.xp || 0)
  const glyph = AVATARS.find((a) => a.id === player.avatar)?.glyph || '✦'
  const earnedCount = player.achievements.length
  const totalAchievements = ACHIEVEMENTS.length
  const lockedCount = Math.max(0, totalAchievements - earnedCount)

  const filteredAchievements = ACHIEVEMENTS.filter((a) => {
    const on = player.achievements.includes(a.id)
    if (achievementFilter === 'earned') return on
    if (achievementFilter === 'locked') return !on
    return true
  })

  const startEditing = () => {
    setDraftName(player.name || '')
    setDraftGoal(player.primaryGoal || '')
    setEditingProfile(true)
  }

  const saveProfileEdit = (e) => {
    e.preventDefault()
    updateProfile({ name: draftName, primaryGoal: draftGoal })
    setEditingProfile(false)
  }

  return (
    <div className="space-y-5">
      {/* 1. Identity Hero Card */}
      <Panel className="bg-[#0f0c16]/75 border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <div className="flex items-start gap-4 min-w-0">
          <div
            className="shrink-0 w-14 h-14 rounded-2xl border border-[var(--aura-accent)]/35 bg-[var(--aura-accent)]/10 grid place-items-center text-2xl text-[var(--aura-accent)] shadow-[0_0_20px_rgba(212,168,75,0.16)]"
            aria-hidden="true"
          >
            {glyph}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl sm:text-3xl text-ink tracking-wide truncate">
              {player.name}
            </h1>
            <p className="text-sm text-muted mt-0.5">
              {player.title} · {settings.difficulty} · {settings.dailyDuration} min/day
            </p>
          </div>
        </div>

        {/* Frosted Goal Inset Row */}
        {!editingProfile ? (
          <div className="mt-4 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-2.5 flex items-center justify-between gap-3 min-w-0">
            <p className="text-sm text-ink/90 min-w-0 break-words">
              <span className="text-[11px] font-mono uppercase tracking-[0.16em] text-muted mr-2">Goal:</span>
              {player.primaryGoal || <span className="text-muted italic">No primary goal set yet</span>}
            </p>
            <button
              type="button"
              onClick={startEditing}
              className="shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs font-medium text-muted hover:text-ink hover:border-white/20 transition-colors"
            >
              Edit
            </button>
          </div>
        ) : (
          <form onSubmit={saveProfileEdit} className="mt-4 rounded-xl border border-[var(--aura-accent)]/25 bg-white/[0.03] p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-muted">Seeker name</span>
                <input
                  type="text"
                  maxLength={40}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="w-full rounded-lg bg-obsidian-2/90 border border-white/12 px-3 py-1.5 text-sm text-ink focus:outline-none focus:border-[var(--aura-accent)]/60"
                  placeholder="Your name"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-muted">Goal</span>
                <input
                  type="text"
                  maxLength={200}
                  value={draftGoal}
                  onChange={(e) => setDraftGoal(e.target.value)}
                  className="w-full rounded-lg bg-obsidian-2/90 border border-white/12 px-3 py-1.5 text-sm text-ink focus:outline-none focus:border-[var(--aura-accent)]/60"
                  placeholder="What are you working toward?"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProfile(false)}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-muted hover:text-ink transition-colors"
              >
                Cancel
              </button>
              <Btn type="submit" className="px-3.5 py-1.5 text-xs">
                Save
              </Btn>
            </div>
          </form>
        )}

        {/* Compact 3-Stat Strip */}
        <div className="mt-4 pt-3.5 border-t border-white/8 grid grid-cols-3 gap-2 sm:gap-4 text-center sm:text-left">
          <div className="min-w-0">
            <span className="text-xs sm:text-sm font-semibold text-ink font-mono tabular-nums">
              Level {level}
            </span>
          </div>
          <div className="min-w-0 sm:text-center">
            <span className="text-xs sm:text-sm font-semibold text-ink font-mono tabular-nums">
              {earnedCount} / {totalAchievements} Achievements
            </span>
          </div>
          <div className="min-w-0 sm:text-right">
            <span className="text-xs sm:text-sm font-semibold text-ink font-mono tabular-nums">
              {player.titles.length} {player.titles.length === 1 ? 'Title' : 'Titles'} Earned
            </span>
          </div>
        </div>
      </Panel>

      {/* 2. Titles as Sleek Pills */}
      <Panel className="bg-[#0f0c16]/75 border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <H>Titles</H>
        <div className="flex flex-wrap gap-2">
          {player.titles.map((title) => {
            const isActive = title === player.title
            return (
              <span
                key={title}
                className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                  isActive
                    ? 'border-[var(--aura-accent)]/50 text-[var(--aura-accent)] bg-[var(--aura-accent)]/10 shadow-[0_0_12px_rgba(212,168,75,0.18)]'
                    : 'border-white/10 bg-white/[0.04] text-ink/90'
                }`}
              >
                {title}
              </span>
            )
          })}
        </div>
      </Panel>

      {/* 3. Achievements with Filter Pills & Fixed Icon Slot */}
      <Panel className="bg-[#0f0c16]/75 border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <H className="mb-0">Achievements ({earnedCount}/{totalAchievements})</H>
          <div className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.03] p-0.5 text-xs">
            {[
              { id: 'all', label: 'All' },
              { id: 'earned', label: `Earned (${earnedCount})` },
              { id: 'locked', label: `Locked (${lockedCount})` },
            ].map((tab) => {
              const active = achievementFilter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAchievementFilter(tab.id)}
                  className={`rounded-full px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--aura-accent)]/15 text-[var(--aura-accent)] border border-[var(--aura-accent)]/40'
                      : 'text-muted hover:text-ink border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>

        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {filteredAchievements.map((a) => {
            const on = player.achievements.includes(a.id)
            const gateId =
              a.id === 'gremlin-mastered'
                ? 'beast-01'
                : a.id === 'troll-mastered'
                  ? 'beast-02'
                  : a.id === 'beast-complete'
                    ? 'beast-09'
                    : a.id === 'human-complete'
                      ? 'human-09'
                      : a.id === 'sage-complete'
                        ? 'sage-09'
                        : null

            return (
              <li
                key={a.id}
                className={`rounded-xl p-3.5 border flex items-start gap-3 min-w-0 transition-colors ${
                  on
                    ? 'bg-white/[0.04] border-white/10 border-l-2 border-l-[var(--aura-accent)]/75 border-t-[var(--aura-accent)]/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'bg-white/[0.015] border-white/5 opacity-60'
                }`}
              >
                <div className="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.04] border border-white/8 overflow-hidden">
                  {gateId ? (
                    <GateEmblem gateId={gateId} size="tiny" state={on ? 'completed' : 'locked'} />
                  ) : (
                    <span
                      className={`text-sm leading-none ${on ? 'text-[var(--aura-accent)]' : 'text-muted'}`}
                      aria-hidden="true"
                    >
                      {on ? '✦' : '◇'}
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="font-medium text-sm text-ink leading-snug break-words">
                      {a.name}
                    </span>
                    {on && (
                      <span
                        className="shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--aura-accent)]/15 border border-[var(--aura-accent)]/40 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--aura-accent)]"
                        aria-label="Earned"
                      >
                        ✓
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted leading-relaxed break-words">
                    {a.description}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      </Panel>

      {/* 4. Subtle Settings Footer Link */}
      <div className="pt-1 text-center sm:text-right">
        <Link
          to="/settings"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-[var(--aura-accent)] transition-colors"
        >
          Manage save, sync &amp; invitations in Settings →
        </Link>
      </div>
    </div>
  )
}
