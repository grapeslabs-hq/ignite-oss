import { useEffect, useRef } from 'react'
import { cycleTheme } from '../state/theme.ts'
import { useLight, useThemeMode } from '../lib/scheme.ts'

/**
 * The foot of the left panel (<ui-sidebar-foot>, public/ui/sidebar-foot.js): About (the landing page), Settings (opens
 * <ui-dialog id="settings">, components/Settings.tsx), the User guide (a dialog of its own, from guide/*.md) and the theme
 * button, which only asks (a bubbling ui-theme-cycle). Phones have no left panel: the same foot sits at the end of the page
 * (App.tsx).
 */
export function SidebarFoot({ className }: { className?: string }) {
  const mode = useThemeMode()
  const light = useLight()
  const el = useRef<HTMLElement>(null)
  useEffect(() => {
    const foot = el.current
    if (!foot) return
    const onCycle = () => { cycleTheme() }
    foot.addEventListener('ui-theme-cycle', onCycle)
    return () => foot.removeEventListener('ui-theme-cycle', onCycle)
  }, [])
  return <ui-sidebar-foot ref={el} className={className} about-href="/about" settings-for="settings" theme={mode} effective={light ? 'light' : 'dark'} />
}
