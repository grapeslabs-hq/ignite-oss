---
app: Ignite
reviewed: 2026-12-24
---

## What Ignite is for {#about}

Ignite is a planner for financial independence and early retirement. You enter your money, your spending and your plans, and Ignite shows how likely your money is to last, the earliest date you could stop working, and how real life compares with the plan.

Some features appear only when the person who runs this server has turned them on.

Every number is a model of the future built from what you entered. It is not financial advice or a guarantee.

## Getting started {#start}

1. Sign in with your email address and password. The first time, press **Enter Ignite** if you are asked to.
2. Choose **Guided setup**, **Import a plan file** or **Explore an example**.
3. In the guided setup, answer the ten short steps: you, assets, growth, inflation, spending, bad markets, income, taxes, one-time events and a review. The projection updates as you type, and you can change everything later in **Plan**.
4. Press **Create plan**. The **Overview** opens with your plan score, the chance your money lasts and the date you could stop working.
5. Tap the ⓘ next to an input for a one-line explanation.

## Your plan score and the odds {#score}

The **Overview** is your home screen.

- **Plan score** is one number from 0 to 10. It counts the simulated markets, the smooth expected path, and how early the plan fails in the worst markets. A plan without recurring spending has no score until you add some.
- **Succeeds in X of 400 simulated markets** replays your plan 400 times with different random market returns. A replay succeeds when the money lasts to the age in **Plan until age**. Tap **What does this mean?** to read how to interpret it.
- As a rough guide, 85% or more is robust. Between 60% and 85% works in normal markets, but a poor decade early on could force changes. Below 60% is fragile.
- On the wealth chart, the darker band holds the middle half of the replays and the lighter one holds 80% of them.
- **When can you stop working?** finds the earliest date your plan meets the target you choose. Press **Find my date**. It needs at least one income that ends when you stop working. Then **Use this date** or **Save as scenario**.
- Switch between **Nominal** and **Today's** money, and change the display currency at the top right.

## What-ifs and comparing plans {#whatifs}

A what-if is a copy of your plan where you change only what differs.

- Press **+** next to **Scenarios** (on a phone, tap the plan name at the top), then choose **What-if fork**, **Duplicate**, **Blank**, **From plan file** or **Guided setup**. A fork follows its parent, so later changes to the parent flow through.
- The **Quick what-if** sliders on the Overview try different returns, inflation or spending without touching your plan. **Save as new scenario** keeps the result.

### Comparing side by side

**Compare** puts the scenarios you pick side by side: score, success rate, end balance and what each one changes.

### What would help most

On the Overview, Ignite tests changes such as spending less, working longer or delaying a big expense against 400 simulated markets, and ranks them by how much they raise your success rate. **Try it** previews a change without saving it, and **Save** keeps it as a what-if.

## Bad markets, history and spending rules {#bad-markets}

### Stress tests

Open **Stress** (on a phone, **Stress tests** beside Overview). **Historical replays** starts your plan in each year of market history since 1928 and counts how many starting years it survives. Tap a year to draw it. **Shocks** adds one bad thing on top of your plan: a 35% crash in the first year, a lost decade, an inflation spike, living to 100 and, if you hold single stocks or crypto, a 70% fall in them.

### Real market returns

In **Plan**, **Assumptions**, set **Market model** to **Historical**. Ignite then replays 5-year stretches of real US stock and bond returns since 1928, so crashes and long streaks appear as often as they really did. Set your **Stock share** too.

### Spending rules

In **Plan**, **Spending in bad markets** lets your spending adapt: **Guardrails** cut flexible spending by a set share when the portfolio falls behind plan and restore it after, and **Floor & ceiling** moves it with the portfolio. Mark each expense **Flexible** or essential when you edit it. Essentials, taxes and one-time events are never cut. The card shows the success rate with and without the rule.

## Your holdings {#holdings}

In **Plan**, **Assumptions**, press **Break it down for a suggested return** under **Starting assets**. The **Holdings** card then lists what you own by type (cash, bonds, global equities, a single ETF, single stocks, property, crypto and more), each with an amount, a currency and a note, and **Starting assets** becomes their sum. Press **Use a single number instead** to go back.

### Return and risk from your holdings

Ignite suggests an expected return and volatility from your mix, shows how it worked them out under **How this was worked out**, and lists **Things to know** such as concentration, currency exposure and illiquidity. Press **Apply suggestion** once, or turn on **Follow my holdings** to keep them in step. Editing return or volatility by hand turns following off. These are planning assumptions, not a forecast.

## AI second opinion and ideas {#ai}

An AI can critique your assumptions and suggest changes to test. It is there when the person who runs this server has connected an AI service.

- With holdings in your plan, press **Get an AI opinion** under **Suggested from your holdings**.
- On the Overview, under **What would help most**, press **Ask AI for more ideas**.
- You first see exactly what will be sent and can untick or edit it. Nothing is sent until you press **Send**. Your name, check-ins and other scenarios are never sent. It goes to the AI service set up by whoever runs this server.
- The AI only proposes. Ignite checks every answer against fixed limits and measures every idea itself. Nothing changes until you press **Apply**, **Try it** or **Save**, and anything an AI contributed carries an **AI** badge.

**Settings**, **AI** shows how many questions you have left today. Everything else in Ignite works without AI.

## Track, goals and the monthly email {#track}

In **Track**, add a **New check-in** once a month or a quarter: the month, what you own and, if you like, what you spent. Ignite shows whether you are ahead or behind plan, draws your real balances over the projected path, and keeps a history of check-ins. **Re-base** restarts the plan from a real number, and you can undo it right after.

### Goals and kept plans

**Goals** holds up to 10 milestones for your net worth: an amount (optionally in today's money) and optionally a month to reach it by. You see your progress, the month the plan reaches it from your latest check-in, and the chance of having it in time. Track also draws the **Usual range** around the plan line and tells you where a check-in sits among the simulated markets, and shows what moved between two check-ins.

**Kept plans** save the plan as it was, up to 3 (a fourth replaces the oldest), so you can go on comparing check-ins with it after you change the plan.

### Monthly check-in email

In **Settings**, **Email**, turn on **Send me the monthly check-in**. Once a month you get your plan score, how it changed since last time and what moved it, with a link to Ignite. The first one arrives at the start of next month. Every email has a link that stops it. Ignite keeps your email address and last month's score only while it is on.

## Export, reports and version history {#export}

In **Settings**, **Your data**, **Export plan file** saves every scenario and check-in as one `.ignite.json` file, and **Import plan file** adds it back as new scenarios or replaces everything.

### CSV export

In **Year by year**, choose yearly or monthly and press **Download CSV** to get every number of the table for a spreadsheet.

### PDF report

On the Overview, press **PDF report** for a printable page of the scenario you pick: score and odds, projection, stress tests, what would help most and every assumption. **Download PDF** uses your browser's print dialog, so you save it as a PDF there. Nothing is sent or stored.

### Version history

In **Settings**, **Your data**, press **Open** next to **Version history**. Ignite keeps a snapshot of your plan from the start of each day you edit it, and one right before any restore. **Restore** replaces your plan after saving the current one first, so you can undo a restore the same way. It reaches back over the last 30 days you edited.

## Share a plan {#share}

### A read-only link for your adviser

On the Overview press **Share**, or in **Settings**, **Your data** press **Manage links**. Pick up to 10 scenarios, optionally name the link (only you see the name) and press **Make a link**. Copy it right away: it is shown only once.

Whoever has the link sees the inputs and results of those scenarios, read only, without an account. They never see your check-ins, notes or account. A link works for 90 days, you can renew or **Revoke** it at any time, and you can have 5 working at once.

### Plan with your partner

On the Overview press **Partner**, or in **Settings**, **Your data** press **Manage** under **Share your plan**. Invite up to 3 people, each able to edit or only to view. Make an invite link and send it yourself: it works for one person within 7 days and is shown only once.

Your partner signs in with their own account, and picks your plan in the plan switcher beside their own. They see everything in your plan, check-ins and notes included, but never your account, backups or adviser links. When you both change something, Ignite merges the edits, keeps both versions of the same item, and says who changed what last. You can remove anyone, and a partner can **Leave**. Someone without an account can create one with the invite link.

## Connect an AI assistant {#assistant}

Ask an assistant such as Claude or ChatGPT about your plan, using Ignite's own calculations.

1. In **Settings**, **AI assistants**, copy the address.
2. In your assistant, add a custom connector (an MCP server) with that address.
3. Sign in when it asks, check what it asks for, then allow it.
4. Ask, for example, "When could I stop working?"

The assistant can read your own plans and run Ignite's calculations on them. It cannot change or delete anything. What it reads is sent to the assistant you chose when you ask a question, and the answers are not financial advice. **Disconnect** removes any assistant from the list.

## Your data {#data}

In Ignite, your plans and check-ins live on Ignite's server, with a copy on your device so it opens offline. Edits made offline are kept on the device and saved when you are back online. **Settings**, **Your data** exports everything as a plan file.

**Settings**, **Danger zone** holds **Delete all scenarios**, which you can undo right after, and **Reset Ignite**, which deletes every scenario, check-in and the version history and keeps your account. Reset asks you to type your email address and your password. Export your plan first if you might want it again.

**Account**, in the account menu, changes your name and password, and deletes your account with everything in it.
