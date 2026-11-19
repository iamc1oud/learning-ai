import { Coins } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { type Course, type Usage, fmt } from '../lib/api'

/** Model + token spend for the generation that produced this course. */
export function UsageLine({ c }: { c: Course }) {
  return <UsageBadges model={c.model} u={c.usage} secs={c.gen_secs} missing="Token usage not tracked for this course" />
}

/** Model + token badges; shared by the course header and each tutor reply. */
export function UsageBadges({ model, u, secs, missing }: { model: string; u?: Usage | null; secs?: number; missing?: string }) {
  const items: [string, string][] = [['Model', model]]
  if (u) items.push(['Input', fmt(u.input)], ['Output', fmt(u.output)], ['Thinking', fmt(u.thinking)])
  if (u?.cached) items.push(['Cached', fmt(u.cached)])
  if (u) items.push(['Total', fmt(u.input + u.output)])
  if (secs) items.push(['Time', `${secs.toFixed(1)}s`])
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Generation usage">
      <Coins className="size-3.5 text-muted-foreground" />
      {items.map(([k, v]) => (
        <Badge key={k} variant="outline" className="font-normal"><span className="text-muted-foreground">{k}</span><span className="font-mono">{v}</span></Badge>
      ))}
      {!u && missing && <span className="text-muted-foreground">{missing}</span>}
    </div>
  )
}
