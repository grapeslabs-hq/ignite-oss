// Live number formatting for the app's number inputs (kept free of React so it can be unit-tested).
// The separators follow the language in use (separatorsFor): 1,234.5 in English, 1.234,5 in German, 1 234,5 in French,
// 12,34,567 (lakh grouping) in Hindi. Without them the functions use the English ones.

/** How a language writes numbers: its grouping and decimal characters, and whether it groups the Indian way (12,34,567). */
export interface Separators { group: string; decimal: string; indian?: boolean }
export const ENGLISH_SEPARATORS: Separators = { group: ',', decimal: '.' }

/** The separators of a language, from Intl. */
export function separatorsFor(lang: string): Separators {
  try {
    const parts = new Intl.NumberFormat(lang, { minimumFractionDigits: 1 }).formatToParts(1234567.5)
    const group = parts.find((p) => p.type === 'group')?.value ?? ','
    const decimal = parts.find((p) => p.type === 'decimal')?.value ?? '.'
    const ints = parts.filter((p) => p.type === 'integer').map((p) => p.value)
    return { group, decimal, indian: ints.length === 3 && ints[1].length === 2 }
  } catch { return ENGLISH_SEPARATORS }
}

const group = (digits: string, s: Separators) => {
  if (!s.indian || digits.length <= 3) return digits.replace(/\B(?=(\d{3})+(?!\d))/g, s.group)
  const head = digits.slice(0, -3)
  return head.replace(/\B(?=(\d{2})+(?!\d))/g, s.group) + s.group + digits.slice(-3)
}
/** Characters that may stand for the decimal point: the language's own, and "." where "." is not its grouping. */
const decimalChars = (s: Separators) => (s.decimal !== '.' && s.group !== '.' ? [s.decimal, '.'] : [s.decimal])
const isDigit = (ch: string) => ch >= '0' && ch <= '9'

export interface TypingOptions { decimals: number; grouping: boolean; negative: boolean; separators?: Separators }

/**
 * Format what the user is typing, as they type: grouping separators in the whole part (when `grouping`), one decimal
 * mark, at most `decimals` decimals, no leading zeros, and a leading minus only if negatives are allowed.
 * Also returns where the caret should sit: after the same number of digits / decimal marks it was after before
 * reformatting, so it survives separators appearing or disappearing.
 */
export function formatTyping(raw: string, caret: number, { decimals, grouping, negative, separators = ENGLISH_SEPARATORS }: TypingOptions): { text: string; caret: number } {
  const dec = decimalChars(separators)
  const meaningful = (ch: string) => isDigit(ch) || dec.includes(ch)
  let before = 0
  for (let i = 0; i < Math.min(caret, raw.length); i++) if (meaningful(raw[i])) before++
  const neg = negative && raw.trim().startsWith('-')
  let whole = ''
  let frac: string | null = null
  for (const ch of raw) {
    if (isDigit(ch)) {
      if (frac === null) whole += ch
      else if (frac.length < decimals) frac += ch
    } else if (dec.includes(ch) && frac === null && decimals > 0) frac = ''
  }
  whole = whole.replace(/^0+(?=\d)/, '') // 007 -> 7
  const shownWhole = whole === '' ? (frac !== null ? '0' : '') : grouping ? group(whole, separators) : whole
  const text = (neg ? '-' : '') + shownWhole + (frac !== null ? `${separators.decimal}${frac}` : '')
  let pos = neg ? 1 : 0
  if (before === 0) return { text, caret: pos }
  let seen = 0
  for (; pos < text.length; pos++) {
    if (isDigit(text[pos]) || text[pos] === separators.decimal) seen++
    if (seen === before) { pos++; break }
  }
  return { text, caret: Math.min(pos, text.length) }
}

/** A number as editable text: grouped whole part, trailing zeros trimmed (5.50 -> 5.5). */
export function editText(n: number, decimals: number, grouping: boolean, separators: Separators = ENGLISH_SEPARATORS): string {
  const [w, f = ''] = n.toFixed(decimals).split('.')
  const whole = grouping ? group(w.replace('-', ''), separators) : w.replace('-', '')
  const frac = f.replace(/0+$/, '')
  return (n < 0 && Number(n.toFixed(decimals)) !== 0 ? '-' : '') + whole + (frac ? `${separators.decimal}${frac}` : '')
}

/** Parse the text of a number input back to a number (separators and stray characters ignored). NaN if there is no number. */
export function parseTyped(text: string, separators: Separators = ENGLISH_SEPARATORS): number {
  const dec = decimalChars(separators)
  let out = ''
  for (const ch of text) {
    if (isDigit(ch) || (ch === '-' && out === '')) out += ch
    else if (dec.includes(ch) && !out.includes('.')) out += '.'
  }
  return parseFloat(out)
}
