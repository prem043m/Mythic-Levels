// Minimal pure-JS QR Code generator (Byte mode, ECC Level L, Versions 2–4, Mask 0).
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
;(() => {
  let x = 1
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]
})()

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(ecCount) {
  let poly = [1]
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Array(poly.length + 1).fill(0)
    const root = GF_EXP[i]
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], root)
    }
    poly = next
  }
  return poly
}

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount)
  const res = new Uint8Array(data.length + ecCount)
  res.set(data)
  for (let i = 0; i < data.length; i += 1) {
    const factor = res[i]
    if (factor !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        res[i + j] ^= gfMul(gen[j], factor)
      }
    }
  }
  return res.slice(data.length)
}

const VERSIONS = [
  { version: 2, size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
]

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || '').slice(0, 78))
  const spec = VERSIONS.find((v) => bytes.length + 2 <= v.dataBytes) || VERSIONS[VERSIONS.length - 1]
  const payload = bytes.slice(0, spec.dataBytes - 2)

  // Bit buffer: 4-bit mode (0100 = byte), 8-bit length, payload, 4-bit terminator
  const bits = []
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1)
  }
  pushBits(0b0100, 4)
  pushBits(payload.length, 8)
  for (const b of payload) pushBits(b, 8)
  pushBits(0, Math.min(4, spec.dataBytes * 8 - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(spec.dataBytes)
  for (let i = 0; i < bits.length / 8; i += 1) {
    let byte = 0
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i * 8 + b]
    data[i] = byte
  }
  const padBytes = [0xec, 0x11]
  for (let i = bits.length / 8, p = 0; i < spec.dataBytes; i += 1, p += 1) {
    data[i] = padBytes[p % 2]
  }

  const ec = rsEncode(data, spec.ecBytes)
  const codewords = new Uint8Array(data.length + ec.length)
  codewords.set(data)
  codewords.set(ec, data.length)

  const n = spec.size
  const grid = Array.from({ length: n }, () => Array(n).fill(null))
  const reserved = Array.from({ length: n }, () => Array(n).fill(false))

  const placeFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr
        const c = c0 + dc
        if (r < 0 || r >= n || c < 0 || c >= n) continue
        const inBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        grid[r][c] = inBox && (inBorder || inCore) ? 1 : 0
        reserved[r][c] = true
      }
    }
  }
  placeFinder(0, 0)
  placeFinder(0, n - 7)
  placeFinder(n - 7, 0)

  // Alignment pattern
  const aPos = spec.align[1]
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const r = aPos + dr
      const c = aPos + dc
      grid[r][c] = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0) ? 1 : 0
      reserved[r][c] = true
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i += 1) {
    if (!reserved[6][i]) { grid[6][i] = i % 2 === 0 ? 1 : 0; reserved[6][i] = true }
    if (!reserved[i][6]) { grid[i][6] = i % 2 === 0 ? 1 : 0; reserved[i][6] = true }
  }

  // Dark module & format info reservation
  grid[n - 8][8] = 1
  reserved[n - 8][8] = true
  for (let i = 0; i < 9; i += 1) {
    if (!reserved[8][i]) reserved[8][i] = true
    if (!reserved[i][8]) reserved[i][8] = true
  }
  for (let i = n - 8; i < n; i += 1) {
    reserved[8][i] = true
    reserved[i][8] = true
  }

  // Place data bits (zigzag) + Mask 0: (r + c) % 2 === 0
  let bitIdx = 0
  const totalBits = codewords.length * 8
  let up = true
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1
    for (let i = 0; i < n; i += 1) {
      const r = up ? n - 1 - i : i
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc
        if (reserved[r][c]) continue
        const bit = bitIdx < totalBits ? (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1 : 0
        bitIdx += 1
        grid[r][c] = (r + c) % 2 === 0 ? bit ^ 1 : bit
      }
    }
    up = !up
  }

  // Format bits for ECC-L (01) + Mask 0 (000) => 0x77c4 (MSB first)
  const fmt = 0x77c4
  const fmtBit = (idx) => (fmt >> (14 - idx)) & 1
  for (let i = 0; i < 6; i += 1) grid[8][i] = fmtBit(i)
  grid[8][7] = fmtBit(6)
  grid[8][8] = fmtBit(7)
  grid[7][8] = fmtBit(8)
  for (let i = 9; i < 15; i += 1) grid[14 - i][8] = fmtBit(i)
  for (let i = 0; i < 8; i += 1) grid[8][n - 1 - i] = fmtBit(14 - i)
  for (let i = 0; i < 7; i += 1) grid[n - 7 + i][8] = fmtBit(6 - i)

  return grid
}
