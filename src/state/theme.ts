// The sidebar foot's theme button (components/SidebarFoot.tsx, <ui-sidebar-foot>): system, light, dark. The choice is kept
// on the account (PUT /api/account/theme), which the server writes into the pages it serves (data-ui-theme on <html>), and
// on this browser (localStorage `ignite-theme`, applied before the first paint by public/theme.js).
import { apiFetch } from '../i18n.ts'
import { applyTheme, nextThemeMode, themeMode, type ThemeMode } from '../lib/scheme.ts'

export const THEME_KEY = 'ignite-theme'

function keep(mode: ThemeMode) {
  try { localStorage.setItem(THEME_KEY, mode) } catch { /* private mode: the choice lasts until the page closes */ }
}

/** The account's theme (from /api/auth/me): shown and kept here. Null: never chosen, so this browser's own stays. */
export function followProfileTheme(theme: string | null | undefined) {
  if (theme !== 'light' && theme !== 'dark' && theme !== 'system') return
  keep(theme)
  applyTheme(theme)
}

/** Cycle the theme: system, light, dark, system. Shown at once, kept here and sent to the account. */
export function cycleTheme(current: ThemeMode = themeMode()): ThemeMode {
  const next = nextThemeMode(current)
  keep(next)
  applyTheme(next)
  void apiFetch('/api/account/theme', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: next }), signal: AbortSignal.timeout(4000),
  }).catch(() => {})
  return next
}
