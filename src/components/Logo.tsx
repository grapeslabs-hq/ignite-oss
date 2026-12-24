import { useId } from 'react'

export function Logo({ compact }: { compact?: boolean }) {
  const gid = `logo-${useId().replace(/:/g, '')}`
  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 64 64" width="32" height="32" className="size-8 min-w-8 shrink-0 drop-shadow-[0_4px_14px_rgba(231,102,36,0.55)] print:drop-shadow-none" aria-hidden>
        <defs>
          <linearGradient id={gid} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#e76624" /><stop offset="0.6" stopColor="#fb923c" /><stop offset="1" stopColor="#fde047" />
          </linearGradient>
        </defs>
        <path d="M33 4c2 10 15 16 15 32a16 16 0 0 1-32 0c0-8 4.5-12.5 8-16 0 6 2.5 9 5.5 10-2.2-9 1.2-19 3.5-26z" fill={`url(#${gid})`} />
        <path d="M32 34c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3-.5-3 .3-6 1-9z" fill="#fff7d6" opacity="0.9" />
      </svg>
      {!compact && <span className="font-display text-[22px] tracking-tight">Ignite</span>}
    </div>
  )
}
