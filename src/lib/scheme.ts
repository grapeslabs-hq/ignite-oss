// The colour scheme the page shows: data-ui-theme on <html> when a theme was chosen, else the system setting. CSS follows
// it by itself (src/index.css); this is for the few colours drawn from code, such as the charts' grid lines.
import { useSyncExternalStore } from 'react'

const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : null
const fixed = () => (typeof document === 'undefined' ? undefined : document.documentElement.dataset.uiTheme)

export const isLight = () => fixed() === 'light' || (fixed() !== 'dark' && !!query?.matches)

function subscribe(onChange: () => void) {
  query?.addEventListener('change', onChange)
  // applyTheme may set or remove data-ui-theme while the page is open.
  const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(onChange)
  watch?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-theme'] })
  return () => { query?.removeEventListener('change', onChange); watch?.disconnect() }
}

/** True while the page shows the light scheme; re-renders when the system setting or data-ui-theme changes. */
export const useLight = () => useSyncExternalStore(subscribe, isLight, () => false)

export type ThemeMode = 'light' | 'dark' | 'system'
/** The person's choice: data-ui-theme is set for light and dark, absent for system. */
export const themeMode = (): ThemeMode => (fixed() === 'light' || fixed() === 'dark' ? (fixed() as ThemeMode) : 'system')
/** Show a choice on this page. */
export function applyTheme(mode: ThemeMode) {
  if (typeof document === 'undefined') return
  if (mode === 'system') document.documentElement.removeAttribute('data-ui-theme')
  else document.documentElement.setAttribute('data-ui-theme', mode)
}
/** The mode the sidebar foot's theme button goes to next: system, light, dark, system. */
export const nextThemeMode = (mode: ThemeMode): ThemeMode => (mode === 'system' ? 'light' : mode === 'light' ? 'dark' : 'system')
/** The person's chosen mode; re-renders when data-ui-theme changes. */
export const useThemeMode = () => useSyncExternalStore(subscribe, themeMode, () => 'system' as ThemeMode)
