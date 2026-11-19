import { useEffect, useState } from 'react'
import { CircleCheck, MessageSquareText, NotebookPen } from 'lucide-react'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import { type Course, count, pct } from '../lib/api'

/** Rail click: which phase to open; `n` makes repeat clicks on the same phase fire again. */
export type Jump = { i: number; n: number }

/** Sticky "on this page" rail: phases with progress, scroll-spy highlight, jump to notes/tutor. */
export function CourseRail({ c, tab, onJump, onNotes, onTutor }: { c: Course; tab: string; onJump: (i: number) => void; onNotes: () => void; onTutor: () => void }) {
  const [active, setActive] = useState(-1)
  useEffect(() => {
    if (tab !== 'plan') return
    const els = c.phases.map((_, i) => document.getElementById(`phase-${i}`)).filter(Boolean) as HTMLElement[]
    const io = new IntersectionObserver(entries => {
      const hit = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (hit) setActive(Number(hit.target.id.slice(6)))
    }, { rootMargin: '-15% 0px -70% 0px' })
    els.forEach(e => io.observe(e))
    return () => io.disconnect()
  }, [c._id, c.phases, tab])
  const item = 'flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted'
  return (
    <nav aria-label="Course navigation" className="sticky top-8 hidden max-h-[calc(100svh-4rem)] w-60 shrink-0 self-start overflow-y-auto py-8 pr-4 lg:block">
      <div className="mb-2 px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">On this page</div>
      <button className={cn(item, 'text-muted-foreground')} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>Overview</button>
      <div className="my-1 ml-[1.05rem] space-y-0.5 border-l pl-1">
        {c.phases.map((p, i) => {
          const pc = count(p.resources), done = pc[1] > 0 && pc[0] === pc[1]
          const on = tab === 'plan' && active === i
          return (
            <button key={i} onClick={() => onJump(i)} aria-current={on || undefined}
              className={cn(item, on ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground')}>
              <span className={cn('mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full text-[10px]',
                done ? 'bg-primary text-primary-foreground' : on ? 'border border-primary text-primary' : 'border')}>
                {done ? <CircleCheck className="size-3" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2">{p.title}</span>
                <span className="mt-1 flex items-center gap-1.5">
                  <Progress value={pct(pc)} className="h-1 flex-1" />
                  <span className="text-[10px] tabular-nums">{pc[0]}/{pc[1]}</span>
                </span>
              </span>
            </button>
          )
        })}
      </div>
      <button className={cn(item, tab === 'notes' ? 'bg-muted font-medium' : 'text-muted-foreground')} onClick={onNotes}><NotebookPen className="mt-0.5 size-4" />Course notes</button>
      <button className={cn(item, 'text-muted-foreground')} onClick={onTutor}><MessageSquareText className="mt-0.5 size-4" />Ask tutor</button>
    </nav>
  )
}
