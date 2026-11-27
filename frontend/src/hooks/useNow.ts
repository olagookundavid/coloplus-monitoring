import { useEffect, useState } from 'react'

// The current time as state, refreshed on an interval, so a component can use
// "now" while rendering without calling Date.now() during render.
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
