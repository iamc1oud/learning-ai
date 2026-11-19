import { Braces, ChevronRight, CircleCheck, CircleX, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { type Usage, fmt } from '../lib/api'

/** What the model is writing right now, read off the partial JSON. */
export function progressOf(text: string) {
  const title = /"title":\s*"([^"]*)/.exec(text)?.[1]
  const phases = [...text.matchAll(/"title":\s*"([^"]*)",\s*"weeks"/g)]
  const res = [...text.matchAll(/"title":\s*"([^"]*)",\s*"url"/g)]
  const p = phases.at(-1), r = res.at(-1)
  const doing = r && (!p || r.index > p.index) ? `Adding “${r[1]}”`
    : p ? `Writing phase ${phases.length}: ${p[1]}` : title ? 'Outlining the course' : 'Thinking'
  return { title, phase: p && `Phase ${phases.length}`, doing, resources: res.length }
}

/** Minimal JSON highlighter: keys, strings, numbers. */
export function JsonLine({ line }: { line: string }) {
  const parts = line.split(/("(?:[^"\\]|\\.)*"?)(\s*:)?/g)
  const out = []
  for (let i = 0; i < parts.length; i += 3) {
    out.push(<span key={i}>{parts[i]}</span>)
    if (parts[i + 1] !== undefined) {
      out.push(<span key={i + 1} className={parts[i + 2] ? 'text-primary' : 'text-amber-700 dark:text-amber-300'}>{parts[i + 1]}</span>)
      if (parts[i + 2]) out.push(<span key={i + 2}>{parts[i + 2]}</span>)
    }
  }
  return <>{out}</>
}

export type Gen = { prompt: string; model: string; text: string; reasoning: string; status: string; error?: string; done?: boolean; usage?: Usage }

/** Live view of course generation: streamed JSON tail + what the model is doing now. */
export function LiveCard({ gen, elapsed, onRetry }: { gen: Gen; elapsed: number; onRetry: () => void }) {
  const lines = gen.text.split('\n')
  const start = Math.max(0, lines.length - 12)
  const pr = progressOf(gen.text)
  const running = !gen.error && !gen.done
  const status = gen.error ? gen.error : gen.status === 'Thinking' && gen.text ? pr.doing : gen.status
  const reasoning = gen.reasoning.trim().split('\n').slice(-6).join('\n')
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="flex items-center gap-1.5 border-b px-3 py-2 text-xs text-muted-foreground">
        <Braces className="size-3.5" />Courses
        {pr.title && <><ChevronRight className="size-3" /><span className="truncate text-foreground">{pr.title}</span></>}
        {pr.phase && <><ChevronRight className="size-3" /><span className="shrink-0 font-mono text-sky-600 dark:text-sky-400">{pr.phase}</span></>}
        <span className="ml-auto shrink-0">{gen.text ? `${lines.length} lines · ${pr.resources} resources` : ''}</span>
      </div>
      {gen.text ? (
        <pre className={cn("max-h-72 overflow-hidden py-2 font-mono text-xs leading-5 transition-[mask-image]", !gen.done && !gen.error && "[mask-image:linear-gradient(to_bottom,transparent,black_70%)]")}>
          {lines.slice(start).map((l, k) => {
            const n = start + k + 1, last = n === lines.length
            return (
              <div key={n} className={cn('flex', last && running && 'bg-muted/60')}>
                <span className={cn('w-12 shrink-0 select-none border-r pr-3 text-right text-muted-foreground/60', last && running && 'text-foreground')}>{n}</span>
                <span className="truncate whitespace-pre pl-3"><JsonLine line={l} /></span>
              </div>
            )
          })}
        </pre>
      ) : reasoning ? (
        <p className="whitespace-pre-wrap px-4 py-3 text-xs italic text-muted-foreground">{reasoning}</p>
      ) : (
        <div className="space-y-2 p-4"><Skeleton className="h-3 w-2/3" /><Skeleton className="h-3 w-1/2" /><Skeleton className="h-3 w-3/5" /></div>
      )}
      <div className="flex items-center gap-2 border-t px-3 py-2 text-xs">
        {gen.error ? <CircleX className="size-4 shrink-0 text-destructive" />
          : gen.done ? <CircleCheck className="size-4 shrink-0 text-emerald-500" />
            : <LoaderCircle className="size-4 shrink-0 animate-spin text-sky-500" />}
        <span className={cn('truncate', gen.error ? 'text-destructive' : running && 'animate-pulse')}>{status}</span>
        {gen.error && <Button variant="outline" size="xs" onClick={onRetry}>Try again</Button>}
        <span className="ml-auto shrink-0 text-muted-foreground">{gen.usage && <>{fmt(gen.usage.input)} in · {fmt(gen.usage.output)} out · </>}{gen.model} · {elapsed}s</span>
      </div>
    </div>
  )
}
