// Search engines and link previews: robots.txt, sitemap.xml, and index.html as served, in the request's language. The
// app's own address is PUBLIC_URL (server/config.js); never a hardcoded domain.
import { LANGUAGES, SOURCE, dirOf } from '../src/lib/i18n-core.js'
import { landingPath, translatorFor } from './i18n.js'

export { landingPath }
/** The landing is the only public, indexable page, once per language: English at `/`, the others at `/<code>/`. */
export const LANDING_LANGUAGES = Object.keys(LANGUAGES)
/** The public, indexable pages. The sitemap lists exactly these; everything else is the signed-in app or an error. */
export const PUBLIC_PAGES = LANDING_LANGUAGES.map(landingPath)

/**
 * The origin to build absolute URLs from: PUBLIC_URL, or (local development, no PUBLIC_URL) the request's own origin.
 * Returns '' when neither is usable, and the addresses then stay root-relative.
 */
export function originFor(req, https = false, publicUrl = '') {
  if (publicUrl) return publicUrl
  const host = String(req?.headers?.host || '')
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `${https ? 'https' : 'http'}://${host}` : ''
}

export function robotsTxt(origin) {
  return ['User-agent: *', 'Allow: /', 'Disallow: /api/', 'Disallow: /oauth/', 'Disallow: /mcp', ...(origin ? [`Sitemap: ${origin}/sitemap.xml`] : []), ''].join('\n')
}

const escape = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' })[c])

/** Every language version of the landing, each URL with all of its alternates (and x-default, English). */
export function sitemapXml(origin) {
  const links = LANDING_LANGUAGES.map((code) => `    <xhtml:link rel="alternate" hreflang="${code}" href="${escape(origin + landingPath(code))}" />`)
    .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${escape(origin + landingPath(SOURCE))}" />`).join('\n')
  const urls = PUBLIC_PAGES.map((p) => `  <url>\n    <loc>${escape(origin + p)}</loc>\n${links}\n  </url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`
}

// index.html carries root-relative addresses in these places; they are made absolute when the page is served.
const ABSOLUTE = /(<meta property="og:image" content=")\//g
const LANDING = /[ \t]*<!-- landing:start -->[\s\S]*?<!-- landing:end -->\n?/
// Filled in per address: the canonical link, og:url, the hreflang alternates and the structured data.
const ADDRESS = /<!-- address -->/
const STRUCTURED = /[ \t]*<script type="application\/ld\+json">[\s\S]*?<\/script>\n?/

/** A translation as HTML: escaped, *emphasis* as <em> (the only markup translations carry), with an optional class. */
const asHtml = (text, emClass) => escape(text).replace(/\*([^*]+)\*/g, (_, inner) => `<em${emClass ? ` class="${emClass}"` : ''}>${inner}</em>`)

const ATTRIBUTES = { alt: 'alt', content: 'content', label: 'aria-label', title: 'title' }
/**
 * index.html's text in one language. An element with data-i18n="key" gets the key's text as its content (such an
 * element holds only text, never an element of its own kind; data-i18n-em="classes" styles its *emphasis*);
 * data-i18n-alt, -content, -label and -title set alt, content, aria-label and title.
 */
export function translateHtml(page, t) {
  const out = page.replace(/<([a-z][a-z0-9]*)\b([^>]*?)\sdata-i18n="([a-z0-9_.]+)"([^>]*)>[\s\S]*?<\/\1>/g, (_, tag, before, key, after) => {
    const em = /data-i18n-em="([^"]*)"/.exec(before + after)?.[1]
    return `<${tag}${before} data-i18n="${key}"${after}>${asHtml(t(key), em)}</${tag}>`
  })
  return out.replace(/<[a-z][a-z0-9]*\b[^>]*\sdata-i18n-(?:alt|content|label|title)="[^"]*"[^>]*>/g, (tag) => {
    for (const [name, target] of Object.entries(ATTRIBUTES)) {
      const key = new RegExp(`\\sdata-i18n-${name}="([a-z0-9_.]+)"`).exec(tag)?.[1]
      if (!key) continue
      const value = escape(t(key))
      const present = new RegExp(`\\s${target}="[^"]*"`)
      tag = present.test(tag) ? tag.replace(present, () => ` ${target}="${value}"`) : tag.replace(/\s*\/?>$/, (end) => ` ${target}="${value}"${end}`)
    }
    return tag
  })
}

function structuredData(origin, lang, t) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Ignite',
    description: t('landing.meta.structured_description'),
    url: origin + landingPath(lang),
    inLanguage: lang,
    image: origin + ogImage(),
    applicationCategory: 'FinanceApplication',
    operatingSystem: 'Web',
  }
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`
}

/** The link-preview image, the same in every language. */
export const ogImage = () => '/og-image.png'

/** The colours of the two schemes' browser bars (theme-color), as in src/index.css (--ink-950). */
const THEME_COLOR = { light: '#f5f3f9', dark: '#09080f' }

/**
 * index.html as served, in language `lang` (`t`: its translator). With `landing` (a signed-out visitor at a landing
 * address, `/` or `/de/`, or an about page) the page keeps the static landing in that language, with a canonical address
 * and og:url of its own, the hreflang alternates of every language and the structured data. Without it (signed in, or an
 * unknown address) the static landing and those tags are left out, so people who are signed in never see it flash before
 * the app opens. `theme` ('light' or 'dark', the one a signed-in person picked) fixes the scheme: data-ui-theme on
 * <html>, which src/index.css reads, and the color-scheme and theme-color tags; without it the page follows the system
 * setting.
 */
export function renderShell(page, { origin, landing = true, lang = SOURCE, t = translatorFor(lang), theme = null }) {
  const fixed = theme === 'light' || theme === 'dark' ? theme : null
  let out = page.replace(/<html\b[^>]*>/, (tag) => tag.replace(/\s(?:lang|dir|data-ui-theme)="[^"]*"/g, '')
    .replace(/^<html/, `<html lang="${lang}" dir="${dirOf(lang)}"${fixed ? ` data-ui-theme="${fixed}"` : ''}`))
  if (fixed) {
    out = out.replace(/<meta name="color-scheme" content="[^"]*" \/>/, `<meta name="color-scheme" content="${fixed}" />`)
      .replace(/[ \t]*<meta name="theme-color" media="[^"]*" content="[^"]*" \/>\n?/g, '')
      .replace(/(<meta name="color-scheme" content="[^"]*" \/>)/, `$1\n    <meta name="theme-color" content="${THEME_COLOR[fixed]}" />`)
  }
  out = translateHtml(out, t)
  out = out.replace(/(<meta property="og:image" content=")\/og-image\.png"/, (_, before) => `${before}${ogImage()}"`)
  out = out.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(t('landing.meta.title'))}</title>`)
  const own = escape(origin + landingPath(lang))
  const tags = [
    `<link rel="canonical" href="${own}" />`,
    `<meta property="og:url" content="${own}" />`,
    ...LANDING_LANGUAGES.map((code) => `<link rel="alternate" hreflang="${code}" href="${escape(origin + landingPath(code))}" />`),
    `<link rel="alternate" hreflang="x-default" href="${escape(origin + landingPath(SOURCE))}" />`,
    structuredData(origin, lang, t),
  ]
  out = out.replace(STRUCTURED, '').replace(ADDRESS, () => (landing ? tags.join('\n    ') : ''))
  out = origin ? out.replace(ABSOLUTE, (_, before) => `${before}${origin}/`) : out
  if (!landing) return out.replace(LANDING, '')
  return out.replace(/(<a data-tpb="brand" href=")\/"/, (_, before) => `${before}${landingPath(lang)}"`)
}
