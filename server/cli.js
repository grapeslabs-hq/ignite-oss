// Manage accounts from the server's shell:
//   node server/cli.js setup-code                  the code the first account needs
//   node server/cli.js users                       every account
//   node server/cli.js add <email> <name>          a new account (prints its password)
//   node server/cli.js password <email>            a new password for them (prints it); signs them out everywhere
//   node server/cli.js verify <email>              mark their address as confirmed
//   node server/cli.js email <email> <new-email>   change their address
//   node server/cli.js remove <email> --yes        delete the account and everything in it, for good
// The same settings as the server (.env or the environment). Passwords are never read from the command line.
import { mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { EMAIL, openAccounts } from './accounts.js'
import { loadEnvFile, readConfig } from './config.js'
import { hashPassword } from './password.js'

const [command = '', ...args] = process.argv.slice(2)
const stop = (message) => { process.stderr.write(`${message}\n`); process.exit(1) }
const say = (line) => process.stdout.write(`${line}\n`)
const USAGE = 'usage: cli.js setup-code | users | add <email> <name> | password <email> | verify <email> | email <email> <new-email> | remove <email> --yes'

let config, accounts
try {
  loadEnvFile()
  config = readConfig()
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })
  accounts = openAccounts(config.dataDir)
  accounts.all()
} catch (e) { stop(e.message) }

const account = (address) => accounts.byEmail(address) || stop(`no account with the address ${address || '(none given)'}`)
const newPassword = () => randomBytes(15).toString('base64url')
/** A note the running server acts on within a minute: what only it can do (server/index.js, sweepRemoved). */
const note = (folder, id) => {
  mkdirSync(join(config.dataDir, folder), { recursive: true, mode: 0o700 })
  writeFileSync(join(config.dataDir, folder, id), '', { mode: 0o600 })
}

switch (command) {
  case 'setup-code': {
    say(accounts.setupCode() || 'There is an account already: no setup code is needed.')
    break
  }
  case 'users': {
    const users = Object.values(accounts.all())
    if (!users.length) say('No accounts yet.')
    for (const u of users) say(`${u.email}\t${u.name}\t${u.verifiedAt ? 'confirmed' : 'not confirmed'}\tsince ${new Date(u.createdAt).toISOString().slice(0, 10)}`)
    break
  }
  case 'add': {
    const [address, ...words] = args
    const name = words.join(' ').replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 80)
    if (!EMAIL.test(address || '') || !name) stop(USAGE)
    if (accounts.byEmail(address)) stop(`there is an account with ${address} already`)
    const password = newPassword()
    accounts.add({ email: address, name, password: await hashPassword(password), verifiedAt: Date.now() })
    say(`Account created. Password (shown once, change it on the account page): ${password}`)
    break
  }
  case 'password': {
    const user = account(args[0])
    const password = newPassword()
    const hash = await hashPassword(password)
    accounts.update(user.id, (u) => {
      u.password = hash
      u.sessionsFrom = Date.now() // every session begun before now has ended
      u.verifiedAt ??= Date.now()
      delete u.resetToken
      delete u.verifyToken
    })
    note('revoke', user.id) // and connected AI assistants lose their access
    say(`New password (shown once, change it on the account page): ${password}`)
    break
  }
  case 'verify': {
    accounts.update(account(args[0]).id, (u) => { u.verifiedAt ??= Date.now(); delete u.verifyToken })
    say('Confirmed.')
    break
  }
  case 'email': {
    const user = account(args[0])
    const next = args[1] || ''
    if (!EMAIL.test(next)) stop(USAGE)
    if (accounts.byEmail(next) && accounts.byEmail(next).id !== user.id) stop(`there is an account with ${next} already`)
    accounts.update(user.id, (u) => { u.email = next; delete u.resetToken; delete u.verifyToken })
    say('Changed.')
    break
  }
  case 'remove': {
    const user = account(args[0])
    if (!args.includes('--yes')) stop(`This deletes ${user.email} and everything in that account for good. Run it again with --yes to do it.`)
    note('removed', user.id) // first: were this to stop here, the server keeps a note for an account that still exists and ignores it
    accounts.remove(user.id)
    say('Removed. The running server deletes their plans and links within a minute.')
    break
  }
  default:
    stop(USAGE)
}
