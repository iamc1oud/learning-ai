import { useCallback, useEffect, useState } from 'react'

/** Ticks once a second while `running`; returns elapsed seconds. */
export function useElapsed(running: boolean) {
  const [s, setS] = useState(0)
  useEffect(() => {
    if (!running) return
    setS(0)
    const t = setInterval(() => setS(x => x + 1), 1000)
    return () => clearInterval(t)
  }, [running])
  return s
}

/** String state mirrored to localStorage; storage failures (private mode) just skip persistence. */
export function useStored(key: string, init: string) {
  const [v, setV] = useState(() => { try { return localStorage.getItem(key) ?? init } catch { return init } })
  const set = useCallback((x: string) => { setV(x); try { localStorage.setItem(key, x) } catch { /* private mode */ } }, [key])
  return [v, set, setV] as const
}
