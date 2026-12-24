// Shared plans (SHARING=true): who may open whose plan, and the
// invites that add people. One file, shares.json:
//   { members: [{ planOwnerId, userId, role, addedAt }], invites: [{ id, planOwnerId, tokenHash, role, createdAt, expiresAt }] }
// A plan is named by its owner's user ID. An invite's secret is 32 random bytes, shown once to the owner: only its
// SHA-256 is kept, it works once and for 7 days, and it is looked up by that hash, so nothing the visitor sends picks a
// person or a plan. The file is read at start and kept in memory; a damaged one is never overwritten.
import { createHash, randomBytes } from 'node:crypto'
import { CorruptDataError, readJson, withLock, writeJson } from './store.js'

export const ROLES = Object.freeze(['editor', 'viewer'])
/** People besides the owner, pending invites included. */
export const MAX_PEOPLE = 3
export const INVITE_MS = 7 * 86_400_000
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export const hashInvite = (token) => createHash('sha256').update(String(token)).digest('hex')

export function createShares({ file, now = Date.now }) {
  // Nothing is shared until load() has read the file; a damaged file leaves this null.
  let state = { members: [], invites: [] }

  const live = (invite) => invite.expiresAt > now()
  const membersOf = (ownerId) => state?.members.filter((m) => m.planOwnerId === ownerId) ?? []
  const invitesOf = (ownerId) => state?.invites.filter((i) => i.planOwnerId === ownerId && live(i)) ?? []
  const view = (i) => ({ id: i.id, role: i.role, createdAt: i.createdAt, expiresAt: i.expiresAt })

  /** Read, change and write as one step. `change` gets a copy; expired invites go with every write. */
  const mutate = (change) => withLock('shares', async () => {
    if (!state) throw new CorruptDataError(file, new Error('shares are closed until it is repaired'))
    const next = structuredClone(state)
    next.invites = next.invites.filter(live)
    const result = change(next)
    if (JSON.stringify(next) !== JSON.stringify(state)) {
      await writeJson(file, next)
      state = next
    }
    return result
  })

  const find = (s, token) => {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null
    const tokenHash = hashInvite(token)
    return s.invites.find((i) => i.tokenHash === tokenHash && live(i)) ?? null
  }

  return {
    async load(onError = () => {}) {
      try {
        const doc = await readJson(file, null)
        state = { members: doc?.members ?? [], invites: doc?.invites ?? [] }
      } catch (e) {
        state = null
        onError(e)
      }
    },

    /** False while the file is damaged: who may open what is not known then. */
    readable: () => state !== null,

    /** 'editor', 'viewer' or null. The owner's own role is the caller's to decide. */
    roleOf: (ownerId, userId) => membersOf(ownerId).find((m) => m.userId === userId)?.role ?? null,
    members: (ownerId) => membersOf(ownerId).map((m) => ({ userId: m.userId, role: m.role, addedAt: m.addedAt })),
    invites: (ownerId) => invitesOf(ownerId).map(view),
    /** The plans shared with this person. */
    sharedWith: (userId) => (state?.members ?? []).filter((m) => m.userId === userId).map((m) => ({ ownerId: m.planOwnerId, role: m.role })),
    /** Someone else can open this plan, or has an invite to. */
    isShared: (ownerId) => membersOf(ownerId).length > 0 || invitesOf(ownerId).length > 0,

    /** { invite, token }, or { full: true } when the plan already has MAX_PEOPLE people and pending invites. */
    invite: (ownerId, role) => mutate((s) => {
      const taken = s.members.filter((m) => m.planOwnerId === ownerId).length + s.invites.filter((i) => i.planOwnerId === ownerId).length
      if (taken >= MAX_PEOPLE) return { full: true }
      const token = randomBytes(32).toString('base64url')
      const invite = { id: randomBytes(9).toString('base64url'), planOwnerId: ownerId, tokenHash: hashInvite(token), role, createdAt: now(), expiresAt: now() + INVITE_MS }
      s.invites.push(invite)
      return { invite: view(invite), token }
    }),

    /** Withdraw a pending invite; false when the owner has no such invite. */
    withdraw: (ownerId, id) => mutate((s) => {
      const before = s.invites.length
      s.invites = s.invites.filter((i) => !(i.planOwnerId === ownerId && i.id === id))
      return s.invites.length < before
    }),

    /** What a secret is for, without using it: { planOwnerId, role }, or null (wrong, used, expired or withdrawn alike). */
    peek(token) {
      const invite = state && find(state, token)
      return invite ? { planOwnerId: invite.planOwnerId, role: invite.role } : null
    },

    /**
     * Use an invite: { ownerId, role, added }, { own: true } (the owner's own link, kept), { full: true } or null.
     * Someone who already has access gets the invite's role.
     */
    accept: (token, userId) => mutate((s) => {
      const invite = find(s, token)
      if (!invite) return null
      const ownerId = invite.planOwnerId
      if (ownerId === userId) return { own: true }
      const member = s.members.find((m) => m.planOwnerId === ownerId && m.userId === userId)
      if (!member && s.members.filter((m) => m.planOwnerId === ownerId).length >= MAX_PEOPLE) return { full: true }
      s.invites = s.invites.filter((i) => i !== invite)
      if (member) member.role = invite.role
      else s.members.push({ planOwnerId: ownerId, userId, role: invite.role, addedAt: now() })
      return { ownerId, role: invite.role, added: !member }
    }),

    /** The owner removes a person, or that person leaves; false when they had no access. */
    remove: (ownerId, userId) => mutate((s) => {
      const before = s.members.length
      s.members = s.members.filter((m) => !(m.planOwnerId === ownerId && m.userId === userId))
      return s.members.length < before
    }),

    /**
     * Reset Ignite and account deletion: this person's plan is no longer shared, and they leave every plan shared with
     * them. Answers who was affected: { partners, owners }.
     */
    removeUser: (userId) => mutate((s) => {
      const partners = s.members.filter((m) => m.planOwnerId === userId).map((m) => m.userId)
      const owners = s.members.filter((m) => m.userId === userId).map((m) => m.planOwnerId)
      s.members = s.members.filter((m) => m.planOwnerId !== userId && m.userId !== userId)
      s.invites = s.invites.filter((i) => i.planOwnerId !== userId)
      return { partners, owners }
    }),

    /** Drop expired invites (also done with every change). */
    sweep: () => mutate(() => {}),
  }
}
