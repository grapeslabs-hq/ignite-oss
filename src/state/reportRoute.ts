// The report's address inside the app: #/report, or #/report?scenario=<id>.
export function reportRoute(hash: string): { scenario: string | null } | null {
  const m = /^#\/report(?:\?(.*))?$/.exec(hash)
  return m ? { scenario: new URLSearchParams(m[1] ?? '').get('scenario') } : null
}
export const reportHref = (scenario: string) => `#/report?scenario=${encodeURIComponent(scenario)}`

/** The Plan page with the form for a new recurring expense open (the Overview's "Add your spending"). */
export const ADD_SPENDING = '#/plan?add=spending'
