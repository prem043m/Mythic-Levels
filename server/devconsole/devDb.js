import { openDb } from '../db.js'

let devDbInstance = null

export function getDevDb(devDbPath = process.env.DEV_DB_PATH || ':memory:') {
  if (devDbInstance) return devDbInstance
  devDbInstance = openDb(devDbPath)
  initDevTables(devDbInstance)
  cleanLeftoverScenarioAccounts(devDbInstance)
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

export function cleanupUser(db, userId) {
  if (!userId) return
  try {
    db.prepare('delete from dev_sessions where user_id=?').run(userId)
    db.prepare('delete from tokens where user_id=?').run(userId)
    db.prepare('delete from commitment_events where user_id=?').run(userId)
    db.prepare('delete from commitments where user_id=?').run(userId)
    db.prepare('delete from usage_counters where user_id=?').run(userId)
    db.prepare('delete from saves where user_id=?').run(userId)
    db.prepare('delete from email_tokens where user_id=?').run(userId)
    db.prepare('delete from verification_codes where user_id=?').run(userId)
    db.prepare('delete from users where id=?').run(userId)
  } catch {
    // Ignore cleanup errors on teardown
  }
}

export function cleanLeftoverScenarioAccounts(db) {
  try {
    const scenarioUsers = db.prepare(`
      select id from users 
      where username like 'devuser_%' 
         or username like 'neg_%' 
         or username like 'comm_%' 
         or username like 'scenario_%'
         or username like 'test_%'
         or (email like '%@dev.local' and id not in (select user_id from dev_sessions))
    `).all()

    for (const u of scenarioUsers) {
      cleanupUser(db, u.id)
    }
  } catch {
    // Table might not exist yet or empty
  }
}

function initDevTables(db) {
  db.exec(`
    create table if not exists dev_sessions (
      user_id integer primary key,
      created_at text not null,
      token_plain text
    );

    create table if not exists dev_manual_checklist (
      id text primary key,
      category text not null,
      title text not null,
      description text not null,
      checked integer not null default 0,
      checked_at text,
      notes text
    );
  `)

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
