import { language } from '../i18n.ts'

/** "2 minutes ago", "yesterday", in the language in use. */
export function ago(at: number, now = Date.now()) {
  const rtf = new Intl.RelativeTimeFormat(language(), { numeric: 'auto' })
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 60) return rtf.format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  return hours < 24 ? rtf.format(-hours, 'hour') : rtf.format(-Math.round(hours / 24), 'day')
}
