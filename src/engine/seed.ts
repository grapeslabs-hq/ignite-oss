import type { Flow, OneOff, Scenario, Workspace } from './types.ts'
import { t } from '../i18n.ts'
import { pctText } from './text.ts'

/** Dark-surface categorical palette (validated for colour-vision deficiency, adjacent pairs). */
export const SCENARIO_COLORS = ['#e76624', '#338ced', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']

export const uid = () => Math.random().toString(36).slice(2, 10)

const spend = (id: string, name: string, category: string, amount: number, extra: Partial<Flow> = {}): Flow =>
  ({ id, name, category, kind: 'expense', amount, frequency: 'monthly', currency: 'SGD', indexed: true, ...extra })
const earn = (id: string, name: string, amount: number, extra: Partial<Flow> = {}): Flow =>
  ({ id, name, category: 'Income', kind: 'income', amount, frequency: 'monthly', currency: 'SGD', indexed: true, ...extra })
const once = (id: string, name: string, category: string, kind: OneOff['kind'], amount: number, date: string, extra: Partial<OneOff> = {}): OneOff =>
  ({ id, name, category, kind, amount, currency: 'SGD', date, indexed: true, ...extra })

/** Fictional example plan every new account starts with. Its texts are written in the language in use when it is created. */
export function seedWorkspace(): Workspace {
  const now = Date.now()
  const base: Scenario = {
    id: uid(),
    name: t('seed.base.name'),
    description: t('seed.base.description'),
    color: SCENARIO_COLORS[0],
    parentId: null,
    createdAt: now,
    assumptions: {
      startDate: `${new Date().getFullYear() + 1}-01`, startAssets: 2_500_000, birthYear: 1985, horizonAge: 95,
      inflation: 0.025, returnRate: 0.05, volatility: 0.12, swr: 0.035, compounding: 'yearly',
      baseCurrency: 'SGD', usdPerSgd: 0.78,
    },
    flows: {
      removed: [],
      items: [
        spend('rent', t('seed.flow.rent'), 'Housing', 3800),
        spend('utilities', t('seed.flow.utilities'), 'Housing', 250),
        spend('groceries', t('seed.flow.groceries'), 'Food', 1200),
        spend('dining', t('seed.flow.dining'), 'Food', 500),
        spend('travel', t('seed.flow.travel'), 'Travel', 15000, { frequency: 'yearly' }),
        spend('gym', t('seed.flow.gym'), 'Health', 200),
        spend('insurance', t('seed.flow.insurance'), 'Health', 250),
        spend('tech', t('seed.flow.tech'), 'Tech', 1500, { frequency: 'yearly' }),
        spend('transport', t('seed.flow.transport'), 'Transport', 300),
        spend('misc', t('seed.flow.misc'), 'Misc', 800),
        earn('salary', t('seed.flow.salary'), 12000, { end: `${new Date().getFullYear() + 3}-12`, indexed: false }),
        earn('consulting', t('seed.flow.consulting'), 3000, { start: `${new Date().getFullYear() + 4}-01`, end: `${new Date().getFullYear() + 8}-12` }),
        earn('pension', t('seed.flow.pension'), 1500, { start: '2050-01' }),
      ],
    },
    oneOffs: {
      removed: [],
      items: [
        once('bonus', t('seed.one_off.bonus'), 'Income', 'income', 60000, `${new Date().getFullYear() + 1}-03`, { indexed: false }),
        once('car', t('seed.one_off.car'), 'Transport', 'expense', 80000, `${new Date().getFullYear() + 2}-06`),
        once('reno', t('seed.one_off.renovation'), 'Housing', 'expense', 50000, `${new Date().getFullYear() + 6}-09`),
      ],
    },
  }
  const retireNow: Scenario = {
    id: uid(),
    name: t('seed.retire_now.name'),
    description: t('seed.retire_now.description'),
    color: SCENARIO_COLORS[1],
    parentId: base.id,
    createdAt: now + 1,
    assumptions: {},
    flows: { items: [], removed: ['salary'] },
    oneOffs: { items: [], removed: ['bonus'] },
  }
  const bear: Scenario = {
    id: uid(),
    name: t('seed.lower_returns.name', { rate: pctText(0.03) }),
    description: t('seed.lower_returns.description'),
    color: SCENARIO_COLORS[2],
    parentId: base.id,
    createdAt: now + 2,
    assumptions: { returnRate: 0.03 },
    flows: { items: [], removed: [] },
    oneOffs: { items: [], removed: [] },
  }
  return {
    version: 1,
    // Marked, so an assistant reading the plan (server/mcp-plan.js) can tell the example from a plan of one’s own.
    scenarios: [base, retireNow, bear].map((s) => ({ ...s, example: true })),
    activeId: base.id,
    compareIds: [base.id, retireNow.id, bear.id],
    displayCurrency: 'SGD',
    realTerms: false,
    updatedAt: now,
  }
}
