import fs from 'node:fs'
import path from 'node:path'

export function renderConsoleHtml() {
  const htmlPath = path.resolve(import.meta.dirname, 'index.html')
  return fs.readFileSync(htmlPath, 'utf8')
}
