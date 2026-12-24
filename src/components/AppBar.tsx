import { useSyncExternalStore, type MouseEvent } from 'react'
import { Logo } from './Logo.tsx'

/** Wide screens (the left panel is there) draw the brand in the panel, the others at the start of the top bar: one brand on screen. */
const WIDE = '(min-width: 1024px)'
const subscribe = (on: () => void) => {
  const q = window.matchMedia(WIDE)
  q.addEventListener('change', on)
  return () => q.removeEventListener('change', on)
}
export const useWideScreen = () => useSyncExternalStore(subscribe, () => window.matchMedia(WIDE).matches, () => true)

/** The flame and name, linking to the app's home. `compact`: the flame alone (phones). */
export function AppBrand({ compact }: { compact?: boolean }) {
  // Inside the app the link goes to the overview without a reload; anywhere else it is a plain link to the app's home.
  const home = (e: MouseEvent) => {
    if (location.pathname !== '/' || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    location.hash = '/overview'
    window.scrollTo({ top: 0 })
  }
  return <a className="app-brand flex items-center" href="/" aria-label="Ignite" onClick={home}><Logo compact={compact} /></a>
}
