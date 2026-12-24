<div align="center">

<img src="public/favicon.svg" alt="" width="84" height="84">

# Ignite

**Plan your early retirement and pressure-test it, on your own server.**

[![Tests](https://github.com/grapeslabs-hq/ignite-oss/actions/workflows/test.yml/badge.svg)](https://github.com/grapeslabs-hq/ignite-oss/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)
![Node.js 26+](https://img.shields.io/badge/Node.js-26%2B-339933)
![Self-hosted](https://img.shields.io/badge/self--hosted-Ubuntu-E95420)

[Features](#features) · [Quick start](#quick-start) · [Configuration](#configuration) ·
[Security](#security-and-privacy) · [Changelog](CHANGELOG.md)

<img src=".github/readme/overview.webp" alt="The Ignite overview: a plan score of 8.1 out of 10, success in 80% of 400 simulated markets, and how the score is built" width="880">

</div>

When can you stop working, and what would have to go wrong for the money to run out? Ignite is a web app for that
question. You enter your assets, spending, income and one-off events; it runs the plan through 400 simulated markets and
through market history, and shows what changes the answer. It runs on your server, so your numbers stay there.

## Features

- **Describe your plan.** Recurring and one-time money in or out, taxes, 15 currencies, and optionally your holdings,
  from which a return and volatility are suggested. A guided setup gets you to a first projection.
- **Test it.** Monte Carlo simulation, stress cases (a crash in year one, a lost decade, an inflation spike, living to
  100), replays of every historical starting year since 1928, spending rules, and a finder for the earliest date you
  could stop working.
- **Compare what-ifs.** Fork a plan, change only what differs, and see them side by side.
- **Follow it.** Record your real net worth now and then and see whether you are ahead of the plan.
- **Optional, each switched on by a setting.** A safe withdrawal rate and FIRE number, a printable report, goals, a
  plan shared with a partner, read-only links for an adviser, a monthly check-in email, and a connection for AI
  assistants (MCP).
- **AI, only if you set it up.** A second opinion on return and volatility and ideas to test, from any service with an
  OpenAI-style API. Without one, the app does not mention it.
- **Made to be used.** Ten languages, a built-in user guide, light and dark, works on a phone and offline.
- **Simple to run.** One Node.js process, data in JSON files, one script to install and one to update. No containers
  and no database server.

## Screenshots

| Compare what-ifs | Check in against the plan |
| --- | --- |
| ![Four scenarios drawn on one chart](.github/readme/compare.webp) | ![The latest balance, ahead of plan, after eight check-ins](.github/readme/track.webp) |
| **Replay history** | **Holdings** |
| ![The plan started in each year of market history](.github/readme/stress.webp) | ![Five holdings by type, with a suggested return and volatility](.github/readme/holdings.webp) |

<div align="center">
<img src=".github/readme/landing.webp" alt="The front page, with the sign-in card" width="880">
</div>

## Quick start

You need:

- an Ubuntu server (x64 or arm64). The app is built on the server; 2 GB of memory is enough;
- a domain name pointing to it;
- optionally, a mail server (SMTP) to send from. **Without one, email addresses are not confirmed, a forgotten
  password can only be reset on the server, and there is no monthly check-in email.**

On the server:

```bash
git clone https://github.com/grapeslabs-hq/ignite-oss.git
cd ignite-oss
sudo ./scripts/setup-server.sh --domain ignite.example.org
sudo nano /etc/ignite/ignite.env      # optional: mail, AI, optional features
sudo ./scripts/deploy.sh
```

The deploy ends with a **setup code**. Open `https://ignite.example.org` and use it to create the first account.

`setup-server.sh` installs Node.js (checked against its published checksum) and Caddy, which gets the HTTPS
certificate. If you already run a reverse proxy, use `--public-url https://ignite.example.org` instead and point the
proxy at `127.0.0.1:3002`; it must pass `X-Forwarded-For` and `X-Forwarded-Proto`.

### Accounts

After the first account, nobody can sign up on their own unless you set `ALLOW_SIGNUP=true`. With `SHARING=true`,
anyone who has an account can invite someone to their plan, and the invite link lets that person create an account, up
to `MAX_ACCOUNTS`. With email on, a sign-up that is not confirmed within two days is removed. On the server:

```bash
sudo ignite-cli users                           # every account
sudo ignite-cli add ada@example.org Ada         # a new account, with a password shown once
sudo ignite-cli password ada@example.org        # a new password, shown once; signs them out everywhere
sudo ignite-cli verify ada@example.org          # confirm an address when email does not arrive
sudo ignite-cli email ada@example.org ada@example.net
sudo ignite-cli remove ada@example.org --yes    # the account and everything in it
sudo ignite-cli setup-code                      # the code for the first account
```

## Updating and rolling back

```bash
git pull && sudo ./scripts/deploy.sh        # on the server
./scripts/deploy.sh --host you@server       # or from your computer: sends your last commit
sudo ./scripts/deploy.sh --rollback         # the release before
```

If a new release does not answer its health check, the previous one is put back by itself. What each update changes is
in [CHANGELOG.md](CHANGELOG.md).

## Backups

```bash
sudo ./scripts/backup.sh                    # accounts, plans and settings, into /var/backups/ignite
sudo ./scripts/restore.sh <archive> --yes
```

The archive holds everybody's plans, your mail password and your AI key: keep it private and copy it off the server.
To back up every night, put `15 3 * * * /path/to/ignite-oss/scripts/backup.sh` in root's crontab, and remove old
archives as you see fit.

A restore keeps the settings of the server it runs on, moves the data that was there aside, and signs everyone out; AI
assistants have to be connected again. Invites, adviser links and check-in emails come back as they were when the
backup was made, including ones revoked since.

## Configuration

On a server the settings are in `/etc/ignite/ignite.env`; after a change run `sudo systemctl restart ignite`. Logs:
`journalctl -u ignite`. Every setting is described in [.env.example](.env.example).

| Setting | What it does | Default |
| --- | --- | --- |
| `PUBLIC_URL` | The address people open; HTTPS unless it is localhost | set by the installer |
| `ALLOW_SIGNUP` | Whether anyone may create an account | `false` |
| `MAX_ACCOUNTS` | The most accounts the server takes | `100` |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | Where email is sent from | none: no email |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | The AI service: its OpenAI-style address, your key and the model | none: no AI |
| `AI_DAILY_REQUESTS_PER_PERSON`, `AI_DAILY_REQUESTS` | AI requests a day, per person and in total; `0` is no limit | `100`, `1000` |
| `FX_REFRESH` | Fetch daily currency rates from api.frankfurter.dev and open.er-api.com | `true` |
| `WITHDRAWAL_RATE` | Safe withdrawal rate and FIRE number | `false` |
| `REPORT` | Printable plan report | `false` |
| `GOALS` | Milestones, kept plans and progress | `false` |
| `SHARING` | Share a plan with another account | `false` |
| `ADVISER_LINKS` | Read-only links to chosen scenarios, without an account | `false` |
| `CHECKIN_EMAIL` | Monthly check-in email (needs mail) | `false` |
| `MCP` | Let people connect an AI assistant that reads their plans | `false` |

### AI assistants

With `MCP=true`, each person finds an address (`https://your.domain/mcp`) under Settings, AI assistants, and adds it to
an assistant that supports MCP connectors. They sign in and approve it in the browser. The assistant can read that
person's plans and run the same calculations; it cannot change anything. Disconnecting it, or changing the password,
ends its access.

## Security and privacy

- Passwords are stored as salted scrypt hashes. Sign-in attempts and emails to one address are limited.
- Plans are **not encrypted at rest**. Whoever runs the server, or holds a backup, can read them.
- The AI features send what a person chooses to the service in `AI_BASE_URL`, only after showing it and only when they
  press Send. What that service keeps is its own matter; choose one you accept, or a model you run yourself.
- An adviser link or a plan invite works for whoever holds it, until it expires or is revoked.
- A connected AI assistant receives what it reads from the person's plans, under its own provider's terms.
- With `FX_REFRESH` on, the server asks two public services for exchange rates and sends nothing about anyone.
- The browser keeps a copy of the plan on the device so that the app opens offline.
- Ignite shows a model of the future built from your own numbers. It is not financial advice.

## Development

With Node.js 26 or newer:

```bash
npm ci
npm run dev                                 # http://localhost:5173, the setup code is in the output
./scripts/test.sh                           # every test
```

## Project layout

| Path | What |
| --- | --- |
| `server/` | the web server: accounts, plans, sharing, email, AI and MCP |
| `src/` | the app in the browser (React); `src/engine/` does the calculations, also used by the server |
| `public/` | icons, the service worker and the shared page elements |
| `locales/`, `guide/` | the words and the user guide, one file per language |
| `api/` | the list of tools an AI assistant is offered |
| `examples/` | two invented plans to import |
| `scripts/`, `deploy/` | build, test, server setup, deploy, backup |
| `test/` | what the server tests share |

## License

[MIT](LICENSE) © 2026 Grapes Labs.
