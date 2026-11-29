export function asClock(clockOrFn) {
  if (typeof clockOrFn === 'function') {
    const fn = clockOrFn
    const read = () => {
      const d = fn()
      if (!(d instanceof Date) || !Number.isFinite(d.getTime())) {
        throw new TypeError('clock must return a valid Date')
      }
      return d
    }
    return Object.assign(read, {
      now: read,
      nowMs: () => read().getTime(),
      iso: () => read().toISOString(),
    })
  }
  if (clockOrFn && typeof clockOrFn.now === 'function') {
    return asClock(clockOrFn.now)
  }
  return systemClock
}

export const systemClock = asClock(() => new Date())

export function createMutableClock(initialOffsetMs = 0) {
  let offsetMs = Number(initialOffsetMs) || 0

  const read = () => new Date(Date.now() + offsetMs)
  return Object.assign(read, {
    now: read,
    nowMs: () => read().getTime(),
    iso: () => read().toISOString(),
    getOffsetMs: () => offsetMs,
    setOffsetMs: (ms) => {
      offsetMs = Number(ms) || 0
      return offsetMs
    },
    addMs: (ms) => {
      offsetMs += Number(ms) || 0
      return offsetMs
    },
    setTargetIso: (targetIso) => {
      const targetTime = new Date(targetIso).getTime()
      if (Number.isFinite(targetTime)) {
        offsetMs = targetTime - Date.now()
      }
      return offsetMs
    },
    reset: () => {
      offsetMs = 0
      return offsetMs
    },
  })
}

export const devClock = createMutableClock()
