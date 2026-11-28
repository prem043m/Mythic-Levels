import fs from 'node:fs'
import path from 'node:path'

let cachedHtml = null

export function renderConsoleHtml() {
  if (!cachedHtml) {
    const htmlPath = path.resolve(import.meta.dirname, 'index.html')
    cachedHtml = fs.readFileSync(htmlPath, 'utf8')
  }
  return cachedHtml
}
