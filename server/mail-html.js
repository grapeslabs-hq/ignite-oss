// How Ignite's emails look. The monthly check-in: the flame-orange block with the score and its ten bars, what moved it,
// how long the money lasts, the last real balance, the closest goal, one button. The account emails (confirm an address,
// reset a password): a plain card with one button. The words come from server/checkin.js and server/account-mail.js,
// which send the same ones as plain text; nothing here is a text or a number of its own. The document, the button and how
// pictures travel with a message are server/mail-frame.js. Everything drawn from numbers is table cells with a height or
// width and a colour, not a picture and not a gradient (Outlook drops those), so it is right for every score.
// Every value goes through escapeHtml: the names of plans and goals are people's own words.
import { fileURLToPath } from 'node:url'
import { button, createMailImages, escapeHtml, mailDocument, safeLink } from './mail-frame.js'

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const NUMBERS = "Charter, 'Bitstream Charter', Cambria, 'Noto Serif', Georgia, serif"
const INK = '#0f0d17'
const MUTED = '#5b566b'
const FLAME = '#fb923c'
const EMPTY_BAR = '#d97223' // a score bar not reached, on the flame
const PALE = '#ece9f2'
const RULE = '#dedae8'
const BREAK = 'overflow-wrap:anywhere;word-break:break-word;' // for the names people gave: a long one breaks, never the layout

// The pictures: logo.png, drawn at twice its size from the SVG next to it.
export const mailImages = createMailImages(fileURLToPath(new URL('./mail-images', import.meta.url)))

const table = (inner, style = '', { role = 'role="presentation"' } = {}) => `<table ${role} width="100%" cellpadding="0" cellspacing="0" border="0" style="${style}">${inner}</table>`
const type = (size, { weight = 400, color = INK, lh = 1.5 } = {}) => `font-family:${SANS};font-size:${size}px;line-height:${lh};font-weight:${weight};color:${color};`
/** Text as HTML; its last two words, and a month and its year, stay together: no word stands alone on a line. */
const words = (text) => escapeHtml(text).replace(/ (?=20\d\d\b)/g, '&nbsp;').replace(/ (?=\S{1,12}$)/, '&nbsp;')
const paragraph = (text, { top = 0, size = 16, color = INK, weight = 400, lh = 1.5, className = '' } = {}) =>
  `<p${className ? ` class="${className}"` : ''} style="margin:${top}px 0 0;${type(size, { color, weight, lh })}${BREAK}">${[text].flat().map(words).join('<br>')}</p>`
const heading = (text) => `<h2 style="margin:0;${type(20, { weight: 700, lh: 1.3 })}letter-spacing:-0.01em;${BREAK}">${escapeHtml(text)}</h2>`
const filler = 'font-size:0;line-height:0;'

// ---- the score

const BARS = 10
const barHeight = (i) => 34 + i * 7
const phoneHeight = (i) => 26 + i * 5
/** How much of bar `i` (from 0) a score fills, 0 to 1. */
const filledShare = (score, i) => Math.min(1, Math.max(0, (score ?? 0) - i))

/** One bar: a cell, or two on top of each other when the score ends inside it. */
function bar(score, i) {
  const share = filledShare(score, i)
  const height = barHeight(i)
  const cell = (h, color, radius, name) => `<tr><td class="${name}" height="${h}" bgcolor="${color}" style="height:${h}px;${filler}background:${color};border-radius:${radius};">&nbsp;</td></tr>`
  if (share === 0 || share === 1) return table(cell(height, share ? INK : EMPTY_BAR, '5px', `b${i}`), 'border-collapse:separate;')
  const filled = Math.round(height * share)
  return table(cell(height - filled, EMPTY_BAR, '5px 5px 0 0', 'rest') + cell(filled, INK, '0 0 5px 5px', 'part'), 'border-collapse:separate;')
}

function scoreBars(score, label) {
  const cells = Array.from({ length: BARS }, (_, i) => `<td valign="bottom" style="${filler}">${bar(score, i)}</td>`)
  return table(`<tr>${cells.join(`<td class="gap" width="8" style="width:8px;${filler}">&nbsp;</td>`)}</tr>`, 'table-layout:fixed;margin:30px 0 0;', { role: `role="img" aria-label="${escapeHtml(label)}"` })
}

/** The bars' heights on a phone, where the inline ones are too tall. */
function phoneBars(score) {
  const rules = Array.from({ length: BARS }, (_, i) => `.b${i}{height:${phoneHeight(i)}px!important}`)
  const i = Math.floor(score ?? 0)
  const share = filledShare(score, i)
  if (share > 0 && share < 1) {
    const filled = Math.round(phoneHeight(i) * share)
    rules.push(`.rest{height:${phoneHeight(i) - filled}px!important}.part{height:${filled}px!important}`)
  }
  return rules.join('')
}

function hero({ month, score, greeting, line }) {
  const brand = table(`<tr><td width="32" style="width:32px;">${mailImages.img('logo')}</td>`
    + `<td style="padding:0 0 0 10px;${type(16, { weight: 600, lh: 1.3 })}">Ignite</td>`
    + `<td align="right" style="${type(16, { weight: 500, lh: 1.3 })}text-align:right;">${escapeHtml(month)}</td></tr>`)
  const title = score.figure
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:34px 0 0;"><tr><td valign="bottom" style="vertical-align:bottom;">`
      + `<h1 class="score" style="margin:0;font-family:${NUMBERS};font-size:156px;line-height:131px;mso-line-height-rule:exactly;font-weight:700;letter-spacing:-0.045em;text-indent:-4px;color:${INK};white-space:nowrap;">${escapeHtml(score.figure)}</h1></td>`
      + `<td valign="bottom" class="unit" style="vertical-align:bottom;padding:0 0 1px 18px;${type(24, { weight: 600, lh: 1.25 })}">${escapeHtml(score.outOf)}<br>${escapeHtml(score.grade)}</td></tr></table>`
    : `<h1 class="none" style="margin:34px 0 0;font-family:${NUMBERS};font-size:60px;line-height:1.05;font-weight:700;letter-spacing:-0.04em;color:${INK};">${escapeHtml(score.title)}</h1>`
  return `<tr><td class="hero" bgcolor="${FLAME}" style="background:${FLAME};padding:32px 48px 40px;">${brand}${title}${scoreBars(score.value, score.alt)}`
    + `${paragraph(score.figure ? [greeting, line] : line, { top: 22, size: 20, weight: 600, lh: 1.4, className: 'line' })}</td></tr>`
}

// ---- the sections

const LABEL = 96 // the months, left of the bars
// Where a value fits is decided for a phone (390 px: 342 of text), the narrowest place these emails are read in.
const PHONE_TEXT = 342

/** Two amounts as bars from zero, true to scale (so no padding on a bar: it would add to its width); the value inside the bar, or after one too short for it. */
function amounts(rows) {
  const longest = Math.max(...rows.map((r) => Array.from(r.value).length))
  const size = longest > 14 ? 14 : 16
  const need = longest * size * 0.62 + 24
  const stacked = need > (PHONE_TEXT - LABEL) / 2 // too long to stand beside the month on a phone: it goes under it
  const room = PHONE_TEXT - (stacked ? 0 : LABEL)
  const row = ({ label, value, share, now }) => {
    const text = `${type(size, { weight: 700, lh: 1.2 })}white-space:nowrap;`
    const color = now ? FLAME : PALE
    const width = `${Math.round(share * 1000) / 10}%`
    const inside = share * room >= need
    const shape = `height:38px;background:${color};border-radius:7px;`
    const cells = inside
      ? `<td width="${width}" height="38" bgcolor="${color}" style="width:${width};${shape}"><p style="margin:0 0 0 12px;${text}">${escapeHtml(value)}</p></td>${share < 1 ? `<td style="${filler}">&nbsp;</td>` : ''}`
      : `${share > 0 ? `<td width="${width}" height="38" bgcolor="${color}" style="width:${width};${shape}${filler}">&nbsp;</td>` : ''}<td height="38" style="height:38px;padding:0 0 0 ${share > 0 ? 12 : 0}px;${text}">${escapeHtml(value)}</td>`
    const cls = stacked ? ' class="ui-stack"' : ''
    return `<tr><td${cls} width="${LABEL}" style="width:${LABEL}px;padding:12px 14px 0 0;box-sizing:border-box;${type(15, { color: MUTED, lh: 1.3 })}">${escapeHtml(label)}</td>`
      + `<td${stacked ? ' class="ui-stack under"' : ''} style="padding:12px 0 0;">${table(`<tr>${cells}</tr>`, 'table-layout:fixed;border-collapse:separate;')}</td></tr>`
  }
  return table(rows.map(row).join(''), 'table-layout:fixed;')
}

/** The size of the figures of one row: smaller when the longest is long (an amount in rupiah has eighteen characters). */
const figureSize = (items) => {
  const longest = Math.max(...items.map((x) => Array.from(x.figure || '').length))
  return longest <= 8 ? 38 : longest <= 10 ? 34 : longest <= 13 ? 28 : 23
}
/** A big figure. Plain spaces in it: the typeface has no no-break one, and the one that stands in is far too wide. */
const big = (figure, size) =>
  `<p${size > 32 ? ' class="big"' : ''} style="margin:0;font-family:${NUMBERS};font-size:${size}px;line-height:42px;font-weight:700;letter-spacing:-0.02em;color:${INK};${size > 23 ? 'white-space:nowrap;' : ''}">${escapeHtml(figure.replace(/[\u00a0\u202f]/g, ' '))}</p>`

/** One or two figures: side by side (under each other on a phone when a title or a figure is long), or one with its words beside it. */
function figures(items) {
  const size = figureSize(items)
  if (items.length === 1 && items[0].figure) {
    const [{ title, figure, caption }] = items
    const long = Array.from(figure).length > 10
    return heading(title) + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 0;"><tr><td${long ? ' class="ui-stack"' : ''} valign="middle">${big(figure, size)}</td><td${long ? ' class="ui-stack beside"' : ''} valign="middle" style="padding:0 0 0 18px;">${paragraph(caption)}</td></tr></table>`
  }
  const stacked = items.some((x) => !x.figure || Array.from(x.title).length > 17 || Array.from(x.figure || '').length > 9)
  const column = ({ title, figure, caption }, i) => `<td class="${stacked ? 'ui-stack' : 'half'}${i ? ' second' : ''}" width="50%" valign="top" style="width:50%;padding:0 ${i ? '0 0 18px' : '18px 0 0'};">`
    + `${heading(title)}${figure ? `<div style="padding:12px 0 0;">${big(figure, size)}</div>` : ''}${paragraph(caption, { top: 8 })}</td>`
  return table(`<tr>${items.map(column).join('')}</tr>`, 'table-layout:fixed;')
}

/** How far a goal is, as a filled line. */
function meter(share) {
  const done = Math.round(Math.min(1, Math.max(0, share)) * 1000) / 10
  const cell = (style, width = '') => `<td${width && ` width="${width}"`} height="14" style="${width && `width:${width};`}height:14px;${filler}${style}">&nbsp;</td>`
  return `<div style="padding:14px 0 0;">${table(`<tr>${done > 0 ? cell(`background:${FLAME};border-radius:7px;`, `${done}%`) : ''}${done < 100 ? cell('') : ''}</tr>`,
    `table-layout:fixed;border-collapse:separate;background:${PALE};border-radius:7px;`)}</div>`
}

const link = ({ label, href }, style) => (safeLink(href) ? `<a href="${escapeHtml(safeLink(href))}" target="_blank" style="${style}text-decoration:underline;">${escapeHtml(label)}</a>` : '')

function section(s) {
  const after = s.after ? paragraph(s.after, { top: 18 }) : ''
  if (s.figures) return figures(s.figures) + after
  return heading(s.title) + paragraph(s.text, { top: 6 }) + (s.amounts?.length ? amounts(s.amounts) : '') + (s.share === undefined ? '' : meter(s.share)) + after
}

/** The one button, and a plain link beside it (under it on a phone); either may be missing. */
function actions({ main, also }) {
  const press = main ? button({ ...main, background: INK, color: '#ffffff', font: SANS, radius: 10, padding: '18px 28px' }) : ''
  const plain = also ? link(also, type(17, { weight: 600, lh: 1.4 })) : ''
  if (!press || !plain) return press || plain
  return `<table role="presentation" class="ui-wide" cellpadding="0" cellspacing="0" border="0"><tr><td class="ui-stack" valign="middle">${press}</td><td class="ui-stack also" valign="middle" style="padding:0 0 0 24px;">${plain}</td></tr></table>`
}

/**
 * The email. `mail` is what composeCheckin() found to say, each text a whole sentence in `language`:
 * - `month`; `score` { value, figure, outOf, grade, alt }, or without a score { title, alt }; `greeting`, and `line`,
 *   under the bars.
 * - `intro` (or null): { text, action }, before the sections; `sections`, in order: { title, text, amounts?, share?, after? }
 *   or { figures: [{ title, figure, caption }], after? }.
 * - `actions` (or null): { main, also }, each { label, href }; `note` (or null); `why` this email came, and `stop`, its link.
 */
export function checkinHtml({ language, subject, preheader, month, score, greeting, line, intro, sections, actions: links, note, why, stop }) {
  const rows = []
  const row = (html, padding, ruled) => rows.push(`<tr><td style="padding:${padding};${ruled ? `border-top:1px solid ${RULE};` : ''}">${html}</td></tr>`)
  if (intro) row(`${paragraph([greeting, intro.text], { size: 17 })}<div style="padding:24px 0 0;">${actions({ main: intro.action })}</div>`, `34px 0 ${sections.length ? 34 : 0}px`)
  sections.forEach((s, i) => row(section(s), `${i || intro ? 28 : 34}px 0 28px`, i > 0 || !!intro))
  if (links) row(actions(links), '4px 0 0')
  if (note) row(paragraph(note, { color: MUTED }), '22px 0 0')
  return mailDocument({
    language, subject, preheader, background: '#ffffff', color: INK,
    phone: '.hero{padding:24px 24px 30px!important}.score{font-size:112px!important;line-height:94px!important}.none{font-size:46px!important}'
      + '.unit{font-size:20px!important}.line{font-size:18px!important}.gap{width:5px!important}.big{font-size:32px!important}.half{padding-right:10px!important}.half.second{padding:0 0 0 10px!important}'
      + `.ui-stack.under{padding-top:6px!important}.ui-stack.beside{padding:6px 0 0!important}.ui-stack.second{padding:26px 0 0!important}.also{padding:18px 0 0!important;text-align:center!important}${phoneBars(score.value)}`,
    card: {
      background: '#ffffff', flush: true,
      rows: hero({ month, score, greeting, line }) + `<tr><td class="ui-pad" style="padding:0 48px;">${table(rows.join(''))}</td></tr>`,
    },
    foot: { html: `${escapeHtml(why)} ${link(stop, `color:${MUTED};white-space:nowrap;`)}`, color: MUTED, font: SANS, padding: '30px 48px 38px' },
  })
}

/** An email about the account: `title`, `paragraphs` and one button, `action` ({ label, href }). */
export function accountHtml({ language, subject, title, paragraphs, action, notes = [] }) {
  const brand = table(`<tr><td width="32" style="width:32px;">${mailImages.img('logo')}</td><td style="padding:0 0 0 10px;${type(16, { weight: 600, lh: 1.3 })}">Ignite</td></tr>`)
  const body = brand
    + `<h1 style="margin:28px 0 0;font-family:${NUMBERS};font-size:30px;line-height:1.2;font-weight:700;color:${INK};">${escapeHtml(title)}</h1>`
    + paragraphs.map((text) => paragraph(text, { top: 14 })).join('')
    + `<div style="padding:26px 0 0;">${button({ ...action, background: INK, color: '#ffffff', font: SANS, radius: 10, padding: '18px 28px' })}</div>`
    + notes.map((text) => paragraph(text, { top: 18, size: 14, color: MUTED })).join('')
  return mailDocument({
    language, subject, preheader: paragraphs[0], background: '#ffffff', color: INK,
    card: { background: '#ffffff', flush: true, rows: `<tr><td class="ui-pad" style="padding:32px 48px 40px;">${body}</td></tr>` },
    foot: { html: '', color: MUTED, font: SANS, padding: '0' },
  })
}
