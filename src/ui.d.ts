// The custom elements in public/ui/: <ui-footer> (the language picker at the foot of every page), <ui-topbar> (the landing
// page's top bar), <ui-account-menu> (the account control at the top right), <ui-settings> (the Settings entry),
// <ui-dialog> (every dialog, components/ui.tsx Sheet) and <ui-sidebar-foot> (the foot of the left panel, with the User guide).
import type { DetailedHTMLProps, HTMLAttributes } from 'react'

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      /** languages: the codes the language picker offers; language-path (""): one address per language (the landing). */
      'ui-footer': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { languages?: string; 'language-path'?: string }
      /** account-href and account-name only when signed in (no Settings: it is at the bottom of the left panel). */
      'ui-topbar': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { 'account-href'?: string; 'account-name'?: string; 'signout-href'?: string; 'signout-method'?: string }
      /** The account control: nothing shows without account-href (signed out). */
      'ui-account-menu': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { 'account-href'?: string; 'account-name'?: string; 'signout-href'?: string; 'signout-method'?: string; variant?: 'icon' }
      /** The Settings entry: for is the id of the <ui-dialog> it opens; variant "nav" (a navigation item) or "icon". */
      'ui-settings': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { for?: string; variant?: 'nav' | 'icon' }
      /** The foot of the left panel: About, Settings, the User guide (its own dialog) and the theme button. `theme` is
       *  light, dark or system and `effective` light or dark: the app sets them and listens for the bubbling ui-theme-cycle
       *  the button sends. */
      'ui-sidebar-foot': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        'about-href'?: string; 'settings-for'?: string; theme?: 'light' | 'dark' | 'system'; effective?: 'light' | 'dark'
        'guide-src'?: string; 'guide-label'?: string
      }
      /** A dialog: open is the element's property (true opens, false closes); a child with data-ui-dialog-footer is its
       *  footer; size "wide" (760px instead of 560px on wide screens) is for Settings. */
      'ui-dialog': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { heading?: string; open?: boolean; size?: 'wide' | 'xl' }
    }
  }
}
