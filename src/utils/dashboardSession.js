let lastDisplayedProgress = null

export function getLastDisplayedProgress() {
  return lastDisplayedProgress
}

export function setLastDisplayedProgress(progress) {
  lastDisplayedProgress = progress
}

export function resetLastDisplayedProgress() {
  lastDisplayedProgress = null
}
