import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Panel, H, Btn } from '@/components/ui'
import { ROUTES } from '@/config/routes'
import { motion } from 'framer-motion'

/**
 * Review page: lets a user inspect the current gate, its stages,
 * and the rubric criteria before deciding what to revise or seal.
 * Safe read-only surface for locked or in-progress gates.
 */
export default function Review() {
  const [activeSection, setActiveSection] = useState('overview')

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to={ROUTES.world} className="text-sm text-muted underline">← Back to the World Chamber</Link>
        <div className="flex flex-wrap gap-2">
          <Btn variant="ghost" onClick={() => setActiveSection('overview')}>
            Overview
          </Btn>
          <Btn variant="ghost" onClick={() => setActiveSection('stages')}>
            Stages
          </Btn>
          <Btn variant="ghost" onClick={() => setActiveSection('rubric')}>
            Rubric guide
          </Btn>
        </div>
      </div>

      <Panel className={`bg-white/5 border border-white/10 ${activeSection === 'overview' ? '' : 'hidden'}`}>
        <H>Review your current path</H>
        <p className="text-sm text-muted leading-relaxed">
          This page is a read-only look at where you are. Nothing here changes your save,
          your XP, or your mastery. Use it to decide your next step before returning
          to the World Chamber.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link to={ROUTES.world} className="mythic-button-outline inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 rounded text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] focus-visible:ring-offset-2">
            <span>Return to the Chamber</span>
            <span aria-hidden="true" className="ml-1.5">→</span>
          </Link>
          <Link to={ROUTES.journey} className="mythic-button inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 rounded text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--atmosphere-accent)] focus-visible:ring-offset-2">
            <span>Open World Tree</span>
            <span aria-hidden="true" className="ml-1.5">→</span>
          </Link>
        </div>
      </Panel>

      <Panel className={`bg-white/5 border border-white/10 ${activeSection === 'stages' ? '' : 'hidden'}`}>
        <H>Stage rubric at a glance</H>
        <ul className="text-sm text-muted space-y-2 leading-relaxed">
          <li><span className="text-ink font-medium">Specific moment:</span> name one real thing you did, when, and where.</li>
          <li><span className="text-ink font-medium">Trigger / pattern:</span> what pulled you away or set you into motion.</li>
          <li><span className="text-ink font-medium">Action taken:</span> what you actually did in response.</li>
          <li><span className="text-ink font-medium">Lesson:</span> what you'll carry forward.</li>
        </ul>
        <p className="mt-3 text-xs text-muted/80">
          Acceptance checks for Gate keywords and at least 2 of the stage's key structure cues — not whether your account is true or its deeper meaning.
        </p>
      </Panel>

      <Panel className={`bg-white/5 border border-white/10 ${activeSection === 'rubric' ? '' : 'hidden'}`}>
        <H>Acceptance checklist</H>
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="rounded-lg border border-white/10 p-3 flex items-start gap-2">
              <span className="text-cosmic font-bold mt-0.5">{n}</span>
              <span className="text-muted leading-relaxed">{n === 1 ? 'One concrete action named' : n === 2 ? 'Trigger or pattern identified' : n === 3 ? 'Action you took described' : n === 4 ? 'Lesson or insight stated' : 'At least 2 structure cues met'}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted/80">
          If a stage isn't accepted, you can revise the reflection and try again — nothing is lost.
        </p>
      </Panel>
    </motion.div>
  )
}