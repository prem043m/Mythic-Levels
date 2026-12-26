import { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import { api } from '@/services/api/client'

/**
 * Live connection + sync status indicator.
 * Polls backend health and reads sync state from the game store.
 * Shows a calm dot + label, degrades gracefully when offline.
 */
export function ConnectionStatus({ sync }) {
  const [online, setOnline] = useState(true)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let mounted = true
    let timer
    async function poll() {
      if (!mounted) return
      setChecking(true)
      try {
        const r = await api.health()
        setOnline(r.ok)
      } catch {
        setOnline(false)
      } finally {
        if (mounted) setChecking(false)
      }
      timer = setTimeout(poll, 8000)
    }
    poll()
    return () => { mounted = false; clearTimeout(timer) }
  }, [])

  const status = sync?.status || 'idle'
  const dotColor = online
    ? status === 'syncing' ? 'text-cosmic animate-pulse' : 'text-cosmic'
    : 'text-ember'

  const label = !online
    ? 'Offline'
    : status === 'syncing' ? 'Syncing…'
    : status === 'ok' ? 'Synced'
    : status === 'conflict' ? 'Conflict'
    : status === 'error' ? 'Sync error'
    : 'Online'

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.3 }}
      className="flex items-center gap-2 px-3 py-1.5 rounded-full border transition-colors duration-300"
      style={{
        borderColor: online
          ? status === 'syncing' ? 'rgba(76, 201, 240, 0.45)' : 'rgba(76, 201, 240, 0.35)'
          : 'rgba(255, 107, 53, 0.45)',
        color: online
          ? status === 'syncing' ? '#4cc9f0' : '#4cc9f0'
          : '#ff6b35',
      }}
      title={`${label} · ${online ? 'backend reachable' : 'backend unreachable (start with npm run server)'}`}
    >
      <span className={`inline-block h-2 w-2 rounded-full ${dotColor}`} aria-hidden="true" />
      <span className={`text-[10px] font-semibold tracking-wider uppercase ${online ? 'text-ink' : 'text-ember'}`}>{label}</span>
      {checking && <span className="text-[10px] text-muted animate-pulse">·</span>}
    </motion.div>
  )
}