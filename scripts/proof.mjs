import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROOF_REGISTRY_DATA } from '../src/proof/registryData.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const PROOF_RE = /PROOF\[([A-Za-z0-9-]+)\]/

const SERVER_TEST_FILES = [
  'server/server.test.js',
  'server/mailer.test.js',
  'server/emailService.test.js',
  'server/geminiSemanticProvider.test.js',
  'server/commitments.test.js',
  'server/semanticJudge.test.js',
  'server/apiContract.test.js',
  'server/stateMachines.test.js',
  'server/devConsole.test.js',
  'server/coach.test.js',
  'server/progression.test.js',
  'server/adminNotify.test.js',
]

function parseArgs(argv) {
  const opts = { vitestFile: null, skipServer: false, reportPath: path.join(ROOT, 'proof-report.md') }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--vitest-file' && argv[i + 1]) opts.vitestFile = argv[++i]
    else if (argv[i] === '--skip-server') opts.skipServer = true
    else if (argv[i] === '--report' && argv[i + 1]) opts.reportPath = path.resolve(argv[++i])
  }
  return opts
}

function collectVitestProofs(vitestFile) {
  const tmpFile = path.join(os.tmpdir(), `mythic-vitest-proof-${process.pid}-${Date.now()}.json`)
  const args = [path.join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=json', `--outputFile=${tmpFile}`]
  if (vitestFile) args.push(vitestFile)
  const run = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' })
  if (!fs.existsSync(tmpFile)) {
    throw new Error(`Vitest JSON report not produced (exit ${run.status}): ${run.stderr || run.stdout}`)
  }
  const raw = fs.readFileSync(tmpFile, 'utf8')
  fs.unlinkSync(tmpFile)
  const json = JSON.parse(raw)
  const proofs = []
  for (const suite of json.testResults || []) {
    const relFile = path.relative(ROOT, suite.name || '').replace(/\\/g, '/')
    for (const assertion of suite.assertionResults || []) {
      const title = assertion.title || ''
      const fullName = assertion.fullName || title
      const match = PROOF_RE.exec(title) || PROOF_RE.exec(fullName)
      if (!match) continue
      proofs.push({
        id: match[1],
        name: fullName,
        status: assertion.status === 'passed' ? 'passed' : 'failed',
        file: relFile,
        line: assertion.location?.line || 0,
        message: (assertion.failureMessages || []).join('\n').split('\n')[0] || '',
      })
    }
  }
  return proofs
}

function collectServerProofs() {
  const args = [
    '--no-warnings',
    '--import',
    './server/register.mjs',
    '--test',
    '--test-reporter=./scripts/node-json-reporter.mjs',
    ...SERVER_TEST_FILES,
  ]
  const run = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' })
  const stdout = (run.stdout || '').trim()
  if (!stdout) {
    throw new Error(`Server test runner produced no output (exit ${run.status}): ${run.stderr}`)
  }
  const results = JSON.parse(stdout)
  const proofs = []
  for (const item of results) {
    const match = PROOF_RE.exec(item.name || '')
    if (!match) continue
    proofs.push({
      id: match[1],
      name: item.name,
      status: item.status === 'passed' ? 'passed' : 'failed',
      file: item.file ? path.relative(ROOT, item.file).replace(/\\/g, '/') : 'server',
      line: item.line || 0,
      message: (item.message || '').split('\n')[0],
    })
  }
  return proofs
}

export function evaluateRegistry(registry, proofs) {
  const byId = new Map()
  for (const p of proofs) {
    if (!byId.has(p.id)) byId.set(p.id, [])
    byId.get(p.id).push(p)
  }

  const rows = []
  const exceptions = []
  let hasFailure = false

  for (const entry of registry) {
    const matched = byId.get(entry.id) || []
    const passed = matched.filter((m) => m.status === 'passed')
    const failed = matched.filter((m) => m.status !== 'passed')

    let status
    let evidence
    if (entry.status === 'manual') {
      status = 'MANUAL'
      evidence = `${(entry.checklist || []).length} checklist item(s)`
    } else if (entry.status === 'blocked') {
      status = 'BLOCKED'
      evidence = `${matched.length} test(s)`
    } else if (failed.length > 0) {
      status = 'FAIL'
      evidence = `${passed.length}/${matched.length} passed`
      hasFailure = true
      exceptions.push({ id: entry.id, reason: 'FAILED', tests: failed })
    } else if (matched.length === 0) {
      status = 'NO-PROOF'
      evidence = '0 tests'
      hasFailure = true
      exceptions.push({ id: entry.id, reason: 'NO-PROOF', tests: [] })
    } else {
      status = 'PASS'
      evidence = `${matched.length} test(s)`
    }

    rows.push({ id: entry.id, title: entry.title, status, evidence })
  }

  return { rows, exceptions, hasFailure }
}

function formatReport({ rows, exceptions }) {
  const lines = [
    '# Feature Proof Report',
    '',
    '| id | title | status | evidence |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.title} | ${r.status} | ${r.evidence} |`),
  ]

  if (exceptions.length > 0) {
    lines.push('', '## EXCEPTIONS')
    for (const ex of exceptions) {
      lines.push('', `### EXCEPTION: ${ex.id} (${ex.reason})`)
      if (ex.tests.length === 0) {
        lines.push('- No PROOF[...] tests found for active feature.')
      } else {
        for (const t of ex.tests) {
          lines.push(`- Test: ${t.name}`)
          lines.push(`  Location: ${t.file}:${t.line}`)
          if (t.message) lines.push(`  Message: ${t.message}`)
        }
      }
    }
  }

  return lines.join('\n') + '\n'
}

const opts = parseArgs(process.argv.slice(2))
const clientProofs = collectVitestProofs(opts.vitestFile)
const serverProofs = opts.skipServer ? [] : collectServerProofs()
const allProofs = [...clientProofs, ...serverProofs]
const result = evaluateRegistry(PROOF_REGISTRY_DATA, allProofs)
const report = formatReport(result)

fs.writeFileSync(opts.reportPath, report, 'utf8')
process.stdout.write(report)

if (result.hasFailure) {
  process.exit(1)
}
