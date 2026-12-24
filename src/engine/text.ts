import { language } from '../i18n.ts'

// Number formatting for the engine's own texts (lever labels, score notes, flags), in the language in use. The engine runs
// in Node tests and the analysis worker too, so this cannot use src/lib/format.ts (React and the store).

/** A share (0.35) as a percentage in the language in use: "35%", "35 %". */
export const pctText = (share: number, digits = 0) =>
  new Intl.NumberFormat(language(), { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(share)

/** A plain number (an age) in the language in use. */
export const numText = (n: number) => new Intl.NumberFormat(language()).format(n)

/** A short list of names or codes, "A, B", in the language in use. */
export const listText = (items: string[]) => new Intl.ListFormat(language(), { type: 'unit', style: 'short' }).format(items)
