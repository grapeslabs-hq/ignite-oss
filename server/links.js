// Read-only links for an adviser (ADVISER_LINKS=true). One file per owner,
// links/<user id>.json: { links: [{ id, tokenHash, scenarioIds, label, createdAt, expiresAt, revokedAt, lastOpenedAt }] }.
// The link's secret is 32 random bytes, shown once: only its SHA-256 is kept, and it is looked up by that hash in an
// index built from these files, so nothing the visitor sends picks a file or a person.
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { readJson, withLock, writeJson } from './store.js'

export const MAX_LIVE = 5
export const MAX_SCENARIOS = 10
export const MAX_LABEL = 80
const DAY = 86_400_000
export const LIFETIME_MS = 90 * DAY
/** A link that no longer works is forgotten after this long. */
const KEEP_DEAD_MS = 30 * DAY
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex')

export function createLinks({ dir, now = Date.now }) {
  const index = new Map() // tokenHash -> owner id, for every link that is not revoked
  const file = (owner) => join(dir, `${owner}.json`)
  const locked = (owner, fn) => withLock(`links:${owner}`, fn)
  const read = async (owner) => (await readJson(file(owner), null))?.links ?? []
  const live = (link) => !link.revokedAt && link.expiresAt > now()
  const deadSince = (link) => link.revokedAt ?? link.expiresAt

  async function write(owner, links) {
    const kept = links.filter((l) => live(l) || now() - deadSince(l) < KEEP_DEAD_MS)
    for (const l of links) if (l.revokedAt || !kept.includes(l)) index.delete(l.tokenHash)
    if (!kept.length) return rm(file(owner), { force: true })
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeJson(file(owner), { links: kept })
  }

  /** What the owner sees of a link: never the secret or its hash. */
  const view = (l) => ({ id: l.id, label: l.label, scenarioIds: l.scenarioIds, createdAt: l.createdAt, expiresAt: l.expiresAt, lastOpenedAt: l.lastOpenedAt, expired: l.expiresAt <= now() })

  /** Every owner with a file. */
  const owners = async () => (await readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json') && !n.startsWith('.')).map((n) => n.slice(0, -'.json'.length))

  /** Drop the records dead for 30 days, also of people who never change their links again. */
  async function sweep(onError = () => {}) {
    for (const owner of await owners()) {
      try {
        await locked(owner, async () => {
          const links = await read(owner)
          if (links.some((l) => !live(l) && now() - deadSince(l) >= KEEP_DEAD_MS)) await write(owner, links)
        })
      } catch (e) { onError(e) }
    }
  }

  return {
    sweep,
    /** Read every owner's file once, at startup. A damaged file is reported and its links stay closed. */
    async load(onError = () => {}) {
      for (const owner of await owners()) {
        try { for (const l of await read(owner)) if (!l.revokedAt) index.set(l.tokenHash, owner) } catch (e) { onError(e) }
      }
      await sweep(onError)
    },

    list: async (owner) => (await read(owner)).filter((l) => !l.revokedAt).map(view),

    /** { link, token } or { full: true } (the owner already has MAX_LIVE working links). */
    create: (owner, { scenarioIds, label = '' }) => locked(owner, async () => {
      const links = await read(owner)
      if (links.filter(live).length >= MAX_LIVE) return { full: true }
      const token = randomBytes(32).toString('base64url')
      const link = { id: randomBytes(9).toString('base64url'), tokenHash: hashToken(token), scenarioIds, label, createdAt: now(), expiresAt: now() + LIFETIME_MS, revokedAt: null, lastOpenedAt: null }
      await write(owner, [...links, link])
      index.set(link.tokenHash, owner)
      return { link: view(link), token }
    }),

    /** 90 days from now, also for one that has expired: { link }, { full: true } or null (no such link). */
    renew: (owner, id) => locked(owner, async () => {
      const links = await read(owner)
      const link = links.find((l) => l.id === id && !l.revokedAt)
      if (!link) return null
      if (!live(link) && links.filter(live).length >= MAX_LIVE) return { full: true }
      link.expiresAt = now() + LIFETIME_MS
      await write(owner, links)
      index.set(link.tokenHash, owner)
      return { link: view(link) }
    }),

    /** Stop a link for good; false when the owner has no such link. */
    revoke: (owner, id) => locked(owner, async () => {
      const links = await read(owner)
      const link = links.find((l) => l.id === id && !l.revokedAt)
      if (!link) return false
      link.revokedAt = now()
      await write(owner, links)
      return true
    }),

    /** The working link a secret opens, noting when: { owner, link }, or null (wrong, revoked or expired alike). */
    async open(token) {
      if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null
      const tokenHash = hashToken(token)
      const owner = index.get(tokenHash)
      if (!owner) return null
      return locked(owner, async () => {
        const links = await read(owner)
        const link = links.find((l) => l.tokenHash === tokenHash)
        if (!link || !live(link)) return null
        if (!link.lastOpenedAt || now() - link.lastOpenedAt > 60_000) {
          link.lastOpenedAt = now()
          await write(owner, links)
        }
        return { owner, link: view(link) }
      })
    },

    /** Reset Ignite and account deletion: everything of this owner. */
    removeOwner: (owner) => locked(owner, async () => {
      for (const [hash, who] of index) if (who === owner) index.delete(hash)
      await rm(file(owner), { force: true })
    }),
  }
}
