import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const FORBIDDEN_PATTERNS = [
  {
    category: 'XP math',
    description: 'XP level curves, scaling or XP arithmetic must not appear in dashboard or selector files',
    regexes: [
      /1\.12/, // XP curve factor
      /scaleXp/, // XP scaling helper
      /\bxp\s*[-+*/]=/,
      /\bxp\s*[-+*/]\s*\d+/,
      /remaining\s*-=\s*need/,
    ],
  },
  {
    category: 'Mastery math',
    description: 'Mastery completion logic, threshold comparisons, or criteria evaluations must not appear in dashboard or selector files',
    regexes: [
      /evaluateGateCompletion/,
      /evaluateRitualAttempt/,
      /\.quality\s*>=/,
      /\.attempts\s*<=/,
      /threshold\s*[-*<>=/]/,
    ],
  },
  {
    category: 'Streak math',
    description: 'Streak calculations, increments, or day gaps must not appear in dashboard or selector files',
    regexes: [
      /applyStreak/,
      /streak\s*[-+]\s*1/,
      /streak\.current\s*[-+]=/,
      /daysBetween/,
    ],
  },
  {
    category: 'Unlock math',
    description: 'Unlock rule calculations or mutations must not appear in dashboard or selector files',
    regexes: [
      /canUnlockGate/,
      /unlockGate/,
      /\.unlocked\s*=\s*(?:true|false)/,
    ],
  },
]

function scanFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8')
  const violations = []

  for (const { category, description, regexes } of FORBIDDEN_PATTERNS) {
    for (const regex of regexes) {
      if (regex.test(content)) {
        violations.push({
          file: path.basename(filePath),
          category,
          description,
          pattern: regex.toString(),
        })
      }
    }
  }

  return violations
}

describe('Dashboard and Selector integrity guard', () => {
  const targetFiles = [
    path.resolve(process.cwd(), 'src/pages/Dashboard.jsx'),
    path.resolve(process.cwd(), 'src/selectors/today.js'),
    path.resolve(process.cwd(), 'src/components/TodayCard.jsx'),
    path.resolve(process.cwd(), 'src/components/ProgressStrip.jsx'),
    path.resolve(process.cwd(), 'src/components/WorldHeader.jsx'),
    path.resolve(process.cwd(), 'src/utils/dashboardSession.js'),
  ]

  it('ensures target files exist and are scanned', () => {
    for (const filePath of targetFiles) {
      expect(fs.existsSync(filePath), `Expected ${filePath} to exist`).toBe(true)
    }
  })

  it('fails if XP, mastery, streak or unlock math appears in Dashboard or selector files', () => {
    const allViolations = targetFiles.flatMap((filePath) => scanFile(filePath))
    expect(allViolations, `Violations found: ${JSON.stringify(allViolations, null, 2)}`).toEqual([])
  })

  it('verifies that the integrity guard catches synthetic math violations', () => {
    const dummyBadXp = 'const newXp = player.xp * 1.12'
    const dummyBadMastery = 'const ok = evaluateGateCompletion(state, gateId)'
    const dummyBadStreak = 'const nextStreak = applyStreak(state.progress.streak, today)'
    const dummyBadUnlock = 'const canOpen = canUnlockGate(state, gateId)'

    expect(FORBIDDEN_PATTERNS.some((p) => p.regexes.some((r) => r.test(dummyBadXp)))).toBe(true)
    expect(FORBIDDEN_PATTERNS.some((p) => p.regexes.some((r) => r.test(dummyBadMastery)))).toBe(true)
    expect(FORBIDDEN_PATTERNS.some((p) => p.regexes.some((r) => r.test(dummyBadStreak)))).toBe(true)
    expect(FORBIDDEN_PATTERNS.some((p) => p.regexes.some((r) => r.test(dummyBadUnlock)))).toBe(true)
  })

  it('fails if banned guilt or pressure copy appears in TodayCard, ProgressStrip, or Dashboard', () => {
    const BANNED_COPY = [
      /\blost\b/i,
      /\bmissed\b/i,
      /don't break/i,
      /streak will/i,
      /expires in/i,
      /time left/i,
      /countdown/i,
    ]

    const filesToCheck = [
      path.resolve(process.cwd(), 'src/pages/Dashboard.jsx'),
      path.resolve(process.cwd(), 'src/components/TodayCard.jsx'),
      path.resolve(process.cwd(), 'src/components/ProgressStrip.jsx'),
      path.resolve(process.cwd(), 'src/components/WorldHeader.jsx'),
    ]

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8')
      for (const pattern of BANNED_COPY) {
        expect(
          pattern.test(content),
          `Found banned copy pattern ${pattern} in ${path.basename(filePath)}`,
        ).toBe(false)
      }
    }
  })

  it('fails if hard-coded Arcana colors or utilities appear in dashboard components', () => {
    const FORBIDDEN_ARCANA_COLORS = [
      /#(?:ff6b35|d06b4d|d16d4b|c8a96b|c6a15b|4cc9f0|72baca|5daab9)\b/i,
      /\b(?:text|bg|border|ring|from|to)-(?:ember|ancient|cosmic)\b/,
    ]

    const dashboardComponents = [
      path.resolve(process.cwd(), 'src/pages/Dashboard.jsx'),
      path.resolve(process.cwd(), 'src/components/TodayCard.jsx'),
      path.resolve(process.cwd(), 'src/components/ProgressStrip.jsx'),
      path.resolve(process.cwd(), 'src/components/WorldHeader.jsx'),
    ]

    for (const filePath of dashboardComponents) {
      const content = fs.readFileSync(filePath, 'utf8')
      for (const pattern of FORBIDDEN_ARCANA_COLORS) {
        expect(
          pattern.test(content),
          `Found hard-coded Arcana color pattern ${pattern} in ${path.basename(filePath)}`,
        ).toBe(false)
      }
    }
  })
})
