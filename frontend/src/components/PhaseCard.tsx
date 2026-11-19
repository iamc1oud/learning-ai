import { useEffect, useState } from 'react'
import { BookOpen, ChevronDown, CirclePlay, CodeXml, ExternalLink, FileText, Flag, GraduationCap, Link2, MessageSquareText, Newspaper, NotebookPen, Target, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import { type Resource, type Phase, type Patch, type Focus, count, pct } from '../lib/api'
import { type Jump } from './CourseRail'
import { NoteField } from './NoteField'

export const KIND_ICON: Record<string, typeof FileText> = {
  paper: FileText, video: CirclePlay, code: CodeXml, article: Newspaper, book: BookOpen, course: GraduationCap,
}

export function ResourceRow({ r, onToggle, onNote, onAsk, onOpen }: { r: Resource; onToggle: (d: boolean) => void; onNote: (n: string) => void; onAsk: () => void; onOpen: () => void }) {
  const [open, setOpen] = useState(false)
  const Icon = KIND_ICON[r.kind] ?? Link2
  return (
    <div className="group rounded-lg px-3 py-2.5 transition-colors hover:bg-muted/50">
      <div className="flex items-start gap-3">
        <Checkbox className="mt-1" checked={r.done} onCheckedChange={d => onToggle(!!d)} aria-label={`Mark ${r.title} done`} />
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <a href={r.url} target="_blank" rel="noreferrer"
            onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); onOpen() }}
            className={cn('inline-flex items-center gap-1 font-medium hover:underline', r.done && 'text-muted-foreground line-through')}>
            {r.title}<ExternalLink className="size-3 opacity-50" />
          </a>
          <p className="text-sm text-muted-foreground">{r.why}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="capitalize">{r.kind || 'link'}</Badge>
            {r.link_ok === false && <Badge variant="destructive"><TriangleAlert />Link may be dead</Badge>}
            {r.note && !open && <Badge variant="secondary"><NotebookPen />Has notes</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 gap-1 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
          <Button variant="ghost" size="icon-sm" onClick={() => setOpen(!open)} aria-label="Notes"><NotebookPen /></Button>
          <Button variant="ghost" size="icon-sm" onClick={onAsk} aria-label="Ask tutor"><MessageSquareText /></Button>
        </div>
      </div>
      {open && <div className="mt-2 pl-14"><NoteField value={r.note} onSave={onNote} rows={5} placeholder="Notes on this resource (markdown)…" /></div>}
    </div>
  )
}

export function PhaseCard({ p, i, patch, ask, view, jump }: { p: Phase; i: number; patch: (x: Patch) => void; ask: (f: Focus) => void; view: (i: number, j: number, r: Resource) => void; jump?: Jump }) {
  const c = count(p.resources)
  const [open, setOpen] = useState(c[0] < c[1])
  useEffect(() => { if (jump?.i === i) setOpen(true) }, [jump, i])
  return (
    <Card id={`phase-${i}`} className="scroll-mt-6">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CardHeader>
          <CollapsibleTrigger className="flex w-full items-start gap-4 text-left">
            <div className={cn('flex size-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold',
              c[0] === c[1] && c[1] > 0 ? 'border-primary bg-primary text-primary-foreground' : 'bg-muted')}>{i + 1}</div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <CardTitle className="text-base">{p.title}</CardTitle>
              <CardDescription className="flex items-center gap-2">
                {p.weeks && <Badge variant="secondary">Weeks {p.weeks}</Badge>}
                <span>{c[0]}/{c[1]} done</span>
              </CardDescription>
              <Progress value={pct(c)} className="h-1.5" />
            </div>
            <ChevronDown className={cn('mt-2 size-4 shrink-0 transition-transform', open && 'rotate-180')} />
          </CollapsibleTrigger>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="space-y-4 pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border bg-muted/30 p-3 text-sm"><div className="mb-1 flex items-center gap-1.5 font-medium"><Target className="size-4" />Goal</div>{p.goal}</div>
              <div className="rounded-lg border bg-muted/30 p-3 text-sm"><div className="mb-1 flex items-center gap-1.5 font-medium"><Flag className="size-4" />Proof of done</div>{p.proof}</div>
            </div>
            <div className="-mx-3">
              {p.resources.map((r, j) => (
                <ResourceRow key={j} r={r}
                  onToggle={done => patch({ phase: i, resource: j, done })}
                  onNote={note => patch({ phase: i, resource: j, note })}
                  onAsk={() => ask({ phase: i, resource: j, label: r.title })}
                  onOpen={() => view(i, j, r)} />
              ))}
            </div>
            <NoteField value={p.note} onSave={note => patch({ phase: i, note })} placeholder="Phase notes, proof results…" />
            <Button variant="outline" size="sm" onClick={() => ask({ phase: i, label: p.title })}><MessageSquareText />Ask tutor about this phase</Button>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
