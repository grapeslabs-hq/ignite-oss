// The monthly check-in email (CHECKIN_EMAIL=true, with a mail server): once a month, to each person who turned it on,
// the plan score, how it changed and what moved it. Who asked for it, the schedule, sending once per month and the stop
// page are server/lib/mailing.js; this file is Ignite's part: who may get it, and the words. How it looks is mail-html.js.
//
// Kept only while the email is on: the address (mailing.json) and the scores of the last two months with their main
// inputs (scores/<userId>.json). Turning it off (Settings or the stop link), Reset Ignite and account deletion remove them.
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createMailing, periodMonth } from './lib/mailing.js'
import { gradeOf, gradeWord } from '../src/engine/score.ts'
import { checkinHtml, mailImages } from './mail-html.js'
import { checkinScenario, computeScore } from './score.js'
import { readJson, withLock, writeJson } from './store.js'

const KIND = 'checkin'

/** The biggest change between two months' records, as [key, from, to]; ['details'], ['rates'] or ['nothing'] otherwise. */
export function whatMoved(before, now) {
  if (before.plan === now.plan) return [before.score === now.score ? 'nothing' : 'rates']
  const a = before.inputs
  const b = now.inputs
  const sameMoney = a.currency === b.currency
  const share = (x, y) => Math.abs(y - x) / Math.max(Math.abs(x), 1)
  const months = (ym) => (ym ? Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) : null)
  const apart = (x, y, per) => (x === y ? 0 : x === null || y === null ? 1 : Math.abs(months(y) - months(x)) / per)
  // Each change on one scale: a fifth more or less money, one point of return or inflation, four years of horizon or a
  // year of work weigh the same.
  const sizes = [
    ['spending', sameMoney ? share(a.spending, b.spending) : 0],
    ['assets', sameMoney ? share(a.assets, b.assets) : 0],
    ['return', Math.abs(b.returnRate - a.returnRate) * 20],
    ['inflation', Math.abs(b.inflation - a.inflation) * 20],
    ['horizon', Math.abs(b.horizonAge - a.horizonAge) / 20],
    ['stop_work', apart(a.stopWorkDate, b.stopWorkDate, 60)],
    ['start', apart(a.startDate, b.startDate, 60)],
  ].sort((x, y) => y[1] - x[1])
  const [key, size] = sizes[0]
  if (!(size >= 0.005)) return ['details']
  const field = { spending: 'spending', assets: 'assets', return: 'returnRate', inflation: 'inflation', horizon: 'horizonAge', stop_work: 'stopWorkDate', start: 'startDate' }[key]
  return [key, a[field], b[field]]
}

// What the score does when an input grows: more money, return or months of work lift it; more spending, inflation or years
// lower it. Another start can do either, so it is not here.
const LIFTS = { assets: 1, return: 1, stop_work: 1, spending: -1, inflation: -1, horizon: -1 }
// Parts of the plan the email does not know one by one, or the rates: with the rest as it was, they moved the score.
const REST = ['details', 'rates']

const monthsOf = (ym) => { const [y, m] = ym.split('-').map(Number); return y * 12 + (m - 1) }
/** The month before `ym`: the one a check-in sent in `ym` asks for (a check-in is the balance at a month's end). */
const monthBefore = (ym) => { const i = monthsOf(ym) - 1; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}` }

// A name people gave (a plan, a goal), on one line and not endless.
const oneLine = (value, max = 100) => {
  const chars = Array.from(String(value ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim())
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : chars.join('')
}

/** Numbers, money and months in the email's language and the plan's currency. */
function formats(lang, currency) {
  const date = (options) => (ym) => new Intl.DateTimeFormat(lang, { ...options, timeZone: 'UTC' }).format(new Date(`${ym}-15T00:00:00Z`))
  return {
    number: (v) => new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v),
    percent: (v, digits = 0) => new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: digits }).format(v),
    money: (v) => new Intl.NumberFormat(lang, { style: 'currency', currency, maximumFractionDigits: 0 }).format(v),
    month: date({ month: 'long', year: 'numeric' }),
    monthName: date({ month: 'long' }), // where the year is plain: a button, the two bars
  }
}

/** What changed since the last email, as a section. `change` is the score's. */
function movedSection({ t, format, record, before, change }) {
  const { money, percent, month, monthName } = format
  const [moved, from, to] = whatMoved(before, record)
  const value = { spending: money, assets: money, return: (v) => percent(v, 1), inflation: (v) => percent(v, 1), horizon: (age) => t('plan.assumptions.age', { age }) }[moved]
  // "What moved it" only where that is true: the score moved, and in the direction this change moves it.
  const size = (v) => (moved !== 'stop_work' ? v : v ? monthsOf(v) : Infinity) // no month to stop working: later than any
  const fits = change !== 0 && (REST.includes(moved) || Math.sign(size(to) - size(from)) * LIFTS[moved] === Math.sign(change))
  const section = { title: fits ? t('mail.checkin.moved_title') : t('mail.checkin.changed_title') }
  if (value) {
    const amounts = []
    // Two amounts that read the same once rounded say nothing; one below zero has no bar from zero.
    if (value(from) !== value(to)) {
      const top = from >= 0 && to >= 0 ? Math.max(from, to) : 0
      const apart = monthsOf(record.period) - monthsOf(before.period)
      const label = apart < 12 ? monthName : month
      const amount = (period, v, now) => ({ label: label(period), value: value(v), share: top > 0 ? v / top : 0, now })
      amounts.push(amount(before.period, from, false), amount(record.period, to, true))
    }
    return { ...section, text: t(`mail.checkin.moved.${moved}_${to > from ? 'up' : 'down'}`), amounts }
  }
  if (moved === 'stop_work' && from === null) return { ...section, text: t('mail.checkin.moved.stop_work_set', { to: month(to) }) }
  if (moved === 'stop_work' && to === null) return { ...section, text: t('mail.checkin.moved.stop_work_unset', { from: month(from) }) }
  return { ...section, text: t(`mail.checkin.moved.${moved}`, from === undefined ? {} : { from: month(from), to: month(to) }) }
}

/**
 * What the email says about Track (GOALS=true): `balance`, where the last check-in stands (`caption`
 * follows the figure, `text` says it all in one sentence); `goal`, the closest one; `add`, a link that opens the sheet for
 * last month's number, or null when it is there. `track` is src/engine/goals.ts trackSummary. The amounts are in the email
 * only: never stored, never logged.
 */
export function trackParts({ t, track, period, format, appUrl }) {
  const { money, month, monthName, percent } = format
  const last = monthBefore(period)
  const l = track.latest
  const balance = { title: t('mail.checkin.track.title') }
  if (!l) balance.text = balance.caption = t('mail.checkin.track.none')
  else {
    const words = { month: month(l.date), amount: money(l.value), diff: l.diffPct === null ? '' : percent(Math.abs(l.diffPct), 1) }
    balance.figure = words.amount
    Object.assign(balance, l.diffPct === null ? { text: t('mail.checkin.track.outside', words), caption: t('mail.checkin.track.outside_caption', words) }
      : Math.abs(l.diffPct) < 0.0005 ? { text: t('mail.checkin.track.on', words), caption: t('mail.checkin.track.on_caption', words) }
        : l.diffPct > 0 ? { text: t('mail.checkin.track.ahead', words), caption: t('mail.checkin.track.ahead_caption', words) }
          : { text: t('mail.checkin.track.behind', words), caption: t('mail.checkin.track.behind_caption', words) })
    const p = l.placement
    if (p) balance.range = p.below10 ? t('mail.checkin.track.range_below') : p.above90 ? t('mail.checkin.track.range_above') : t('mail.checkin.track.range_within', { count: Math.round(p.pct) })
  }
  let goal = null
  if (track.goal) {
    const { name, share, planReaches } = track.goal
    const words = { percent: percent(Math.min(share, 0.99), 0), month: planReaches ? month(planReaches) : '' }
    goal = { title: oneLine(name), share, text: share >= 1 ? t('mail.checkin.track.goal_reached')
      : !planReaches ? t('mail.checkin.track.goal_never', words)
        // Reckoned from the last check-in: when that is old, the month may be over, and says nothing any more.
        : planReaches < period ? t('mail.checkin.track.goal_passed', words) : t('mail.checkin.track.goal_date', words) }
  }
  const add = l && l.date >= last ? null : { label: t('mail.checkin.track.add', { month: monthName(last) }), href: `${appUrl}#/track?add=${last}` }
  return { balance, goal, add }
}

/**
 * One email. `record` and `before` (or null): { score, untested, success, horizonAge, inputs, plan, period }; `t` and `lang`
 * of the person; `track`: trackSummary, or undefined. Returns { subject, text, html, attachments }: the text says all that
 * the html (server/mail-html.js) shows, in the same order. Without a score this month there is nothing to compare; without
 * one last month, this is the first.
 */
export function composeCheckin({ t, lang, record, before, planName, greeting, appUrl, stopUrl, track }) {
  const format = formats(lang, record.inputs.currency)
  const { number, percent, month } = format
  const plan = oneLine(planName)
  const parts = track ? trackParts({ t, track, period: record.period, format, appUrl }) : null
  const mail = {
    language: lang, month: month(record.period), greeting: greeting(), sections: [], intro: null, note: null,
    why: t('mail.checkin.why'), stop: { label: t('mail.checkin.stop'), href: stopUrl },
  }
  if (record.untested) {
    const missing = t('mail.checkin.no_score.line')
    Object.assign(mail, {
      subject: t('mail.checkin.subject_no_score'), preheader: missing,
      score: { title: t('overview.no_spending.title'), alt: t('overview.no_spending.title') }, line: missing,
      // The form for a new expense, open (src/state/reportRoute.ts ADD_SPENDING).
      intro: { text: t('mail.checkin.no_score.text', { plan }), action: { label: t('mail.checkin.no_score.button'), href: `${appUrl}#/plan?add=spending` } },
      note: t('mail.checkin.no_score.next'),
    })
    if (parts) mail.sections.push({ figures: [parts.balance], after: parts.balance.range })
  } else {
    const figure = number(record.score)
    const words = { score: figure, grade: gradeWord(t, gradeOf(record.score)) }
    Object.assign(mail, {
      subject: t('mail.checkin.subject', words), preheader: t('mail.checkin.odds', { percent: percent(record.success), age: record.horizonAge }),
      score: { value: record.score, figure, grade: words.grade, outOf: t('mail.checkin.out_of'), alt: t('mail.checkin.score', words) },
      line: t('mail.checkin.first', { plan }),
    })
    if (!before || before.untested) mail.note = t('mail.checkin.next')
    else {
      const change = Math.round((record.score - before.score) * 10) / 10
      const since = { plan, month: month(before.period), change: number(Math.abs(change)) }
      const moved = movedSection({ t, format, record, before, change })
      mail.line = change > 0 ? t('mail.checkin.up', since) : change < 0 ? t('mail.checkin.down', since) : t('mail.checkin.same', since)
      mail.preheader = `${change > 0 ? t('mail.checkin.preheader_up', since) : change < 0 ? t('mail.checkin.preheader_down', since) : t('mail.checkin.preheader_same', since)} ${moved.text}`
      mail.sections.push(moved)
    }
    const odds = { percent: percent(record.success), age: record.horizonAge }
    const lasts = { title: t('mail.checkin.lasts_title'), figure: odds.percent, caption: t('mail.checkin.odds_caption', odds), text: t('mail.checkin.odds', odds) }
    mail.sections.push({ figures: parts ? [lasts, parts.balance] : [lasts], after: parts?.balance.range })
  }
  if (parts?.goal) mail.sections.push(parts.goal)
  // One button, and a plain link for the rest. Without a score the button is the missing number's, before the sections.
  const open = { label: t('mail.checkin.open'), href: appUrl }
  mail.actions = record.untested ? (parts?.add ? { also: parts.add } : null) : parts?.add ? { main: parts.add, also: open } : { main: open }
  const html = checkinHtml(mail)
  return { subject: mail.subject, text: checkinText(t, mail), html, attachments: mailImages.attachments(html) }
}

/** The same email as plain text: every sentence and figure of the html, and every link written out. */
function checkinText(t, mail) {
  const pair = (label, value) => t('mail.checkin.pair', { label, value })
  const links = (...list) => list.filter(Boolean).map(({ label, href }) => pair(label, href)).join('\n')
  const lines = (...list) => list.flat().filter(Boolean).join('\n')
  const out = [mail.greeting, lines(mail.month, mail.score.alt, mail.line)]
  if (mail.intro) out.push(mail.intro.text, links(mail.intro.action))
  for (const s of mail.sections) {
    if (s.figures) for (const f of s.figures) out.push(lines(f.title, f.text))
    else out.push(lines(s.title, s.text, (s.amounts ?? []).map((a) => pair(a.label, a.value))))
    if (s.after) out.push(s.after)
  }
  if (mail.actions) out.push(links(mail.actions.main, mail.actions.also))
  if (mail.note) out.push(mail.note)
  out.push(lines(mail.why, links(mail.stop)))
  return out.join('\n\n')
}

/**
 * @param dir          the data directory (mailing.json and scores/)
 * @param mailer       createMailer() of mail.js
 * @param publicUrl    PUBLIC_URL: the link to Ignite and the stop page's address
 * @param enabled      () => whether the switch is on
 * @param userById     (id) => the account, or null
 * @param workspaceOf  async (user) => the saved plan, or null
 * @param rates        () => today's exchange rates, or null
 * @param withSwr      () => WITHDRAWAL_RATE
 * @param translatorFor (language) => t
 */
export function createCheckin({ dir, mailer, publicUrl, enabled, goalsOn = () => false, userById, workspaceOf, rates, withSwr, translatorFor, log = console, now = Date.now, score = computeScore }) {
  const home = String(publicUrl || '').replace(/\/+$/, '')
  const scoresDir = join(dir, 'scores')
  const scoresFile = (userId) => join(scoresDir, `${userId}.json`)
  const locked = (userId, fn) => withLock(`scores:${userId}`, fn)
  const forget = (userId) => locked(userId, () => rm(scoresFile(userId), { force: true }))

  async function build(sub, ctx) {
    const user = userById(sub.userId)
    const workspace = user && (await workspaceOf(user))
    const scenario = checkinScenario(workspace)
    if (!scenario) return null
    const withTrack = goalsOn()
    const { track, trackFailed, ...result } = await score({
      scenarios: workspace.scenarios, id: scenario.id, fx: rates(), withSwr: withSwr(),
      ...(withTrack && { track: { actuals: workspace.actuals ?? [], goals: workspace.goals ?? [] } }),
    })
    if (trackFailed) log.warn?.('the check-in email goes without its Track part', { event: 'checkin.tracking_failed', user: sub.userId })
    // The scores kept for next month hold no check-in amount and no goal: `track` goes into this email only.
    const record = { ...result, period: ctx.period, scenarioId: scenario.id }
    const before = await locked(user.id, async () => {
      // Turned off while the score was computed: keep nothing.
      if (!mailing.get(sub.userId, KIND)?.enabled) return undefined
      const earlier = ((await readJson(scoresFile(user.id), null))?.months ?? []).filter((m) => m.period < ctx.period).slice(-1)
      await mkdir(scoresDir, { recursive: true, mode: 0o700 })
      await writeJson(scoresFile(user.id), { months: [...earlier, record] })
      return earlier[0]?.scenarioId === scenario.id ? earlier[0] : null
    })
    if (before === undefined) return null
    const t = translatorFor(sub.language)
    return composeCheckin({
      t, lang: sub.language, record, before, planName: scenario.name,
      greeting: () => ctx.greeting(user.name), appUrl: `${home}/`, stopUrl: ctx.stopUrl, track,
    })
  }

  const mailing = createMailing({
    app: 'ignite',
    mailer,
    log,
    now,
    file: join(dir, 'mailing.json'),
    stopUrl: home ? `${home}/email/stop` : '',
    kinds: {
      [KIND]: {
        period: periodMonth,
        enabled,
        canSend: (sub) => {
          const user = userById(sub.userId)
          // to the account's address as it is now, also when it was changed on the command line
          if (user?.email) mailing.update(sub.userId, { email: user.email })
          return !!user
        },
        build,
      },
    },
  })

  return {
    /** Offered only while the setting is on and Ignite can send: a mail server and its own address. */
    available: () => enabled() && mailer.enabled === true && !!home,
    status: (userId) => { const s = mailing.get(userId, KIND); return { on: !!s?.enabled, email: s?.enabled ? s.email : null } },
    enable: (userId, { email, language }) => { mailing.enable(userId, KIND, { email, language }) },
    async disable(user) {
      const was = mailing.disable(user.id, KIND)
      await forget(user.id)
      return was
    },
    /** The current address and language of someone who turned it on; stores nothing for anyone else. */
    update(userId, { email, language }) {
      mailing.update(userId, { email, language })
    },
    /** Reset Ignite and account deletion. */
    async remove(user) {
      mailing.removeUser(user.id)
      await forget(user.id)
    },
    /** For the stop page (lib/mailing.js stopRoute): stop by the link's token, then forget the scores. */
    stopper() {
      return {
        stopByToken(token) {
          const found = mailing.findByStopToken(token)
          const was = !!found && mailing.get(found.userId, found.kind)?.enabled === true
          mailing.stopByToken(token)
          if (!was) return found
          const user = userById(found.userId)
          if (user) forget(user.id).catch((e) => log.error?.(`check-in scores not removed: ${e.message}`, { event: 'checkin.forget_failed', user: found.userId }))
          return found
        },
      }
    },
    tick: () => mailing.tick(),
    start: (options) => mailing.start(options),
  }
}
