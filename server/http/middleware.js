export const requestError = (status, code) => Object.assign(new Error(code), { status, code, requestError: true })

export function readJson(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > maxBytes) {
        req.destroy()
        reject(requestError(413, 'payload-too-large'))
      } else {
        chunks.push(c)
      }
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(requestError(400, 'invalid-json'))
      }
    })
    req.on('error', reject)
  })
}
