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
