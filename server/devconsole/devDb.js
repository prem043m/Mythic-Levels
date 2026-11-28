import { openDb } from '../db.js'

let devDbInstance = null

export function getDevDb(devDbPath = process.env.DEV_DB_PATH || ':memory:') {
  if (devDbInstance) return devDbInstance
  devDbInstance = openDb(devDbPath)
  initDevTables(devDbInstance)
  return devDbInstance
}

export function resetDevDb(devDbPath = ':memory:') {
  if (devDbInstance) {
    try { devDbInstance.close() } catch {}
    devDbInstance = null
  }
  return getDevDb(devDbPath)
}

export function closeDevDb() {
  if (devDbInstance) {
    try { devDbInstance.close() } catch {}
    devDbInstance = null
  }
}

function initDevTables(db) {
  db.exec(`
    create table if nde not exists dev_manual_checklist (
      id text primary key,
      category text not null,
      title text not null,
      description text not null,
      checked integer not null default 0,
      checked_at text,
      notes text
    );
  `.replace('nde', ''))

  const count = db.prepare('select count(*) as count from dev_manual_checklist').get().count
  if (count === 0) {
    const defaultChecklist = [
      {
        id: 'real-email-delivery',
        category: 'Auth & Mail',
        title: 'Verify real email delivery via configured SMTP / Resend',
        description: 'Ensure player received actual activation link and OTP code in inbox.',
      },
      {
        id: 'real-gemini-quality',
        category: 'Semantic AI',
        title: 'Review real Gemini semantic feedback latency and tone',
        description: 'Ensure advisory output matches no-shame, constructive framing and completes in <8s.',
      },
      {
        id: 'screen-reader-audit',
        category: 'Accessibility',
        title: 'Screen reader manual pass (NVDA / VoiceOver)',
        description: 'Check headings hierarchy, aria-live announcements for timers and status changes.',
      },
      {
        id: 'mobile-touch-targets',
        category: 'UX / Responsive',
        title: 'Mobile touch target audit (minimum 44x44px)',
        description: 'Confirm ritual timer, buttons, and commitment acceptance are easily tappable.',
      },
      {
        id: 'dark-mode-contrast',
        category: 'Visual & Contrast',
        title: 'WCAG AAA contrast audit on high-chroma elements',
        description: 'Check gold text, amber warnings, and progress borders across dark backgrounds.',
      },
    ]

    const insert = db.prepare('insert into dev_manual_checklist (id, category, title, description, checked) values (?, ?, ?, ?, 0)')
    for (const item of defaultChecklist) {
      insert.run(item.id, item.category, item.title, item.description)
    }
  }
}
