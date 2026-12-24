import { t } from '../i18n.ts'

/** One-line explanations of each spending rule, shared by Plan and the guided setup. Getters: read when shown. */
export const RULE_INFO = {
  get fixed() { return t('rule.info.fixed') },
  get guardrails() { return t('rule.info.guardrails') },
  get band() { return t('rule.info.band') },
}
