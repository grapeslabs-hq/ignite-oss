// When the landing page is shown, and what is on it. Pure functions, no React and no store, so the unit tests run them as
// they are (landing.test.ts).

/** What the landing needs to know about the person: nothing when signed out. */
export interface LandingPerson { name?: string | null; enteredAt?: number | null }

/** The about page (`/about`, `/<code>/about`): the landing page for anyone, signed in or not. */
export const isAboutPath = (pathname: string) => /^\/(?:[a-z]{2}\/)?about\/?$/.test(pathname)

/**
 * What `/` (or `/<code>/`, or an about page) shows: the landing page to anyone signed out, to a signed-in person who has
 * never entered Ignite, and to anyone at the about page; the app itself to everyone else.
 */
export function screenFor(person: LandingPerson | null, pathname: string): 'landing' | 'app' {
  if (!person || isAboutPath(pathname)) return 'landing'
  return person.enteredAt ? 'app' : 'landing'
}

export interface LandingFrame {
  /** The sign-in card (signed out) or the one "Enter Ignite" button (signed in). */
  card: 'sign-in' | 'enter'
  /** The section links of the top bar, in page order (ids of the sections). */
  sections: string[]
  /** <ui-topbar>'s attributes, only when signed in: account-href (its menu's Account) and account-name. */
  topbar: { 'account-href'?: string; 'account-name'?: string }
}

/** The landing page's frame for this person. */
export function landingFrame(person: LandingPerson | null): LandingFrame {
  const topbar: LandingFrame['topbar'] = {}
  if (person) {
    topbar['account-href'] = '/account'
    if (person.name) topbar['account-name'] = person.name
  }
  return { card: person ? 'enter' : 'sign-in', sections: ['features', 'how', 'data'], topbar }
}
