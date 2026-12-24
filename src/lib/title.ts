// Page titles: the most specific words first, then
// " · Ignite". The signed-out landing's title comes from the server (landing.meta.title).
import { useEffect } from 'react'

export const pageTitle = (words: string) => `${words} · Ignite`

/** Sets document.title to `<words> · Ignite` while the screen is shown. */
export function usePageTitle(words: string) {
  useEffect(() => { document.title = pageTitle(words) }, [words])
}
