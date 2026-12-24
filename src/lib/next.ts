// Where to go after signing in: only the pages of this app that send people to sign in (server/auth.js safeNext).
const NEXT = /^(\/join|\/account|\/oauth\/consent\?id=[A-Za-z0-9_-]{16,64})$/

export const nextFrom = (search: string): string => {
  const next = new URLSearchParams(search).get('next') ?? ''
  return NEXT.test(next) ? next : '/'
}
