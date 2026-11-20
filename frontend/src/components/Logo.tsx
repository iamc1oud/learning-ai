import { cn } from '@/lib/utils'

/** App mark: a stepped learning path ending in a goal dot. Same shape as public/favicon.svg, tinted with the theme accent. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-6 shrink-0', className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M7 24h5.5v-5.5H18V13h5" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="stroke-primary-foreground" />
      <circle cx="24" cy="8" r="2.8" className="fill-primary-foreground" />
    </svg>
  )
}
