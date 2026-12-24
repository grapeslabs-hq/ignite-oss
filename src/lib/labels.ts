import { language, t } from '../i18n.ts'

// Names of fixed things the app stores in English as identifiers, shown in the language in use.

/** The categories the app offers (stored as these English words; src/components/charts.tsx CATEGORIES). */
const CATEGORY_KEYS: Record<string, string> = {
  Housing: 'category.housing', Food: 'category.food', Travel: 'category.travel', Lifestyle: 'category.lifestyle',
  Health: 'category.health', Tech: 'category.tech', Transport: 'category.transport', Misc: 'category.misc',
  Taxes: 'category.taxes', Income: 'category.income', Other: 'category.other_kind',
}
/** A category as people read it. One the app does not know (older data, an import) is shown as written. */
export const categoryLabel = (c: string) => (CATEGORY_KEYS[c] ? t(CATEGORY_KEYS[c]) : c)

/** A currency's name from Intl (Singapore dollar, Singapur-Dollar, ...). */
export function currencyName(code: string) {
  try { return new Intl.DisplayNames(language(), { type: 'currency' }).of(code) ?? code } catch { return code }
}
