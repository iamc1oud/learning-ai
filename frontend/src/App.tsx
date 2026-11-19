import { useCallback, useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { toast } from 'sonner'
import {
  ArrowUp, BookOpen, Braces, ChevronDown, ChevronRight, CircleCheck, CirclePlay, CircleX, CodeXml, ExternalLink, FileText,
  Flag, GraduationCap, X, Globe, Minimize2, Columns3, Link2, LoaderCircle, Menu, MessageSquareText, Newspaper, NotebookPen, Plus, Sparkles, Square,
  Target, Trash2, TriangleAlert,
  Palette, Coins, Ellipsis, PanelLeftClose, PanelLeftOpen,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Toaster } from '@/components/ui/sonner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { THEMES, applyTheme, getTheme, type ThemeId } from './theme'

type Resource = { title: string; url: string; kind: string; why: string; done: boolean; note: string; link_ok: boolean | null }
type Phase = { title: string; weeks: string; goal: string; proof: string; note: string; resources: Resource[] }
type Course = { _id: string; prompt: string; model: string; title: string; summary: string; hours_per_week: number; notes: string; phases: Phase[]; usage?: Usage | null; gen_secs?: number }
type Patch = { phase?: number; resource?: number; done?: boolean; note?: string }
type Focus = { phase?: number; resource?: number; label: string }

type Provider = { id: string; label: string; available: boolean; hint: string | null; models: string[] }
const EXAMPLES = [
  "I'm new to LLM inference engines. 16 weeks, 8h/week. Papers, GitHub code, build projects in Rust.",
  'Learn distributed systems from scratch in 10 weeks, 6h/week, with hands-on labs.',
  'Become productive with Rust async and Tokio in 6 weeks.',
]
const KIND_ICON: Record<string, typeof FileText> = {
  paper: FileText, video: CirclePlay, code: CodeXml, article: Newspaper, book: BookOpen, course: GraduationCap,
}

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error((await res.text()) || res.statusText)
  return res.json()
}

/** Tokens for one generation; `output` includes `thinking`. */
type Usage = { input: number; output: number; thinking: number; cached: number }

type StreamEvent =
  | { type: 'status' | 'text' | 'reasoning' | 'error'; text: string }
  | { type: 'usage'; usage: Usage }
  | { type: 'done'; course?: Course }

/** POSTs and feeds each server-sent `data:` JSON event to `on`. */
async function stream(path: string, body: unknown, on: (e: StreamEvent) => void, signal: AbortSignal) {
  const res = await fetch(`/api${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  })
  if (!res.ok || !res.body) throw new Error((await res.text()) || res.statusText)
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buf += value
    const events = buf.split('\n\n')
    buf = events.pop()!
    for (const ev of events) if (ev.startsWith('data: ')) on(JSON.parse(ev.slice(6)))
  }
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** Ticks once a second while `running`; returns elapsed seconds. */
function useElapsed(running: boolean) {
  const [s, setS] = useState(0)
  useEffect(() => {
    if (!running) return
    setS(0)
    const t = setInterval(() => setS(x => x + 1), 1000)
    return () => clearInterval(t)
  }, [running])
  return s
}

/** What the model is writing right now, read off the partial JSON. */
function progressOf(text: string) {
  const title = /"title":\s*"([^"]*)/.exec(text)?.[1]
  const phases = [...text.matchAll(/"title":\s*"([^"]*)",\s*"weeks"/g)]
  const res = [...text.matchAll(/"title":\s*"([^"]*)",\s*"url"/g)]
  const p = phases.at(-1), r = res.at(-1)
  const doing = r && (!p || r.index > p.index) ? `Adding “${r[1]}”`
    : p ? `Writing phase ${phases.length}: ${p[1]}` : title ? 'Outlining the course' : 'Thinking'
  return { title, phase: p && `Phase ${phases.length}`, doing, resources: res.length }
}

/** Minimal JSON highlighter: keys, strings, numbers. */
function JsonLine({ line }: { line: string }) {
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

function ThemeSelect() {
  const [theme, setTheme] = useState<ThemeId>(getTheme)
  return (
    <Select items={THEMES.map(t => ({ value: t.id, label: t.label }))} value={theme} onValueChange={v => { if (!v) return; setTheme(v as ThemeId); applyTheme(v as ThemeId) }}>
      <SelectTrigger className="w-full" aria-label="Theme"><Palette /><SelectValue /></SelectTrigger>
      <SelectContent>{THEMES.map(t => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}</SelectContent>
    </Select>
  )
}

const fmt = (n: number) => n.toLocaleString()

/** Model + token spend for the generation that produced this course. */
function UsageLine({ c }: { c: Course }) {
  return <UsageBadges model={c.model} u={c.usage} secs={c.gen_secs} missing="Token usage not tracked for this course" />
}

/** Model + token badges; shared by the course header and each tutor reply. */
function UsageBadges({ model, u, secs, missing }: { model: string; u?: Usage | null; secs?: number; missing?: string }) {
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

/** Rail click: which phase to open; `n` makes repeat clicks on the same phase fire again. */
type Jump = { i: number; n: number }

/** Sticky "on this page" rail: phases with progress, scroll-spy highlight, jump to notes/tutor. */
function CourseRail({ c, tab, onJump, onNotes, onTutor }: { c: Course; tab: string; onJump: (i: number) => void; onNotes: () => void; onTutor: () => void }) {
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

type Gen = { prompt: string; model: string; text: string; reasoning: string; status: string; error?: string; done?: boolean; usage?: Usage }

/** Live view of course generation: streamed JSON tail + what the model is doing now. */
function LiveCard({ gen, elapsed, onRetry }: { gen: Gen; elapsed: number; onRetry: () => void }) {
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

/** Vela-style prompt box: Enter sends, Shift+Enter newline; Stop while running. */
/** Model picker: one collapsible section per provider, models listed by the backend (Ollama read live). */
function ModelPicker({ providers, model, setModel }: { providers: Provider[]; model: string; setModel: (m: string) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  const [prov, name] = [model.slice(0, model.indexOf(':')), model.slice(model.indexOf(':') + 1)]
  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="Choose model">
        <span className="text-xs opacity-70">{providers.find(p => p.id === prov)?.label.replace(' (local)', '') ?? prov}</span>{name || 'Choose model'}<ChevronDown className={cn('transition-transform', open && 'rotate-180')} />
      </Button>
      {open && (
        <div role="dialog" aria-label="Models" className="absolute bottom-full left-0 z-50 mb-2 max-h-[min(24rem,60vh)] w-72 overflow-y-auto rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-xl">
          {providers.length === 0 && <p className="p-3 text-sm text-muted-foreground">Loading models…</p>}
          {providers.map(p => (
            <Collapsible key={p.id} defaultOpen={p.id === prov || (p.available && !providers.some(q => q.id === prov))}>
              <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-muted">
                <ChevronRight className="size-4 transition-transform group-data-[panel-open]:rotate-90" />
                {p.label}
                <span className={cn('ml-auto size-2 rounded-full', p.available ? 'bg-emerald-500' : 'bg-muted-foreground/40')} />
                <span className="text-xs text-muted-foreground">{p.models.length}</span>
              </CollapsibleTrigger>
              <CollapsibleContent className="pb-1 pl-6">
                {p.hint && <p className="px-2 py-1 text-xs text-muted-foreground">{p.hint}</p>}
                {p.models.map(m => (
                  <button key={m} disabled={!p.available} onClick={() => { setModel(m); setOpen(false) }}
                    className={cn('flex w-full items-center rounded-md px-2 py-1 text-left text-sm hover:bg-muted disabled:pointer-events-none disabled:opacity-50', m === model && 'bg-accent text-accent-foreground')}>
                    {m.slice(m.indexOf(':') + 1)}
                    {m === model && <CircleCheck className="ml-auto size-3.5" />}
                  </button>
                ))}
              </CollapsibleContent>
            </Collapsible>
          ))}
        </div>
      )}
    </div>
  )
}

function Composer({ value, onChange, onSend, onStop, running, model, setModel, providers, placeholder }: {
  value: string; onChange: (v: string) => void; onSend: () => void; onStop: () => void; running: boolean
  model: string; setModel: (m: string) => void; providers: Provider[]; placeholder: string
}) {
  return (
    <div className="rounded-2xl border bg-card p-2 shadow-sm transition-shadow focus-within:ring-2 focus-within:ring-ring/30">
      <Textarea rows={2} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} disabled={running}
        className="min-h-12 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && value.trim() && !running) { e.preventDefault(); onSend() } }} />
      <div className="flex items-center gap-2 px-1">
        <ModelPicker providers={providers} model={model} setModel={setModel} />
        {running
          ? <Button size="icon-sm" className="ml-auto rounded-full" onClick={onStop} aria-label="Stop"><Square className="fill-current" /></Button>
          : <Button size="icon-sm" className="ml-auto rounded-full" onClick={onSend} disabled={!value.trim()} aria-label="Send"><ArrowUp /></Button>}
      </div>
    </div>
  )
}

const count = (rs: Resource[]) => [rs.filter(r => r.done).length, rs.length] as const
const pct = ([done, total]: readonly [number, number]) => (total ? Math.round((done / total) * 100) : 0)
const courseCount = (c: Course) => count(c.phases.flatMap(p => p.resources))

/** Markdown note with GitHub-style Preview/Code tabs. Code saves on blur, so typing doesn't hit the API per keystroke. */
function NoteField({ value, onSave, rows = 3, placeholder }: { value: string; onSave: (v: string) => void; rows?: number; placeholder: string }) {
  const [v, setV] = useState(value)
  const [code, setCode] = useState(false)
  useEffect(() => { setV(value) }, [value])
  const save = () => { if (v !== value) onSave(v) }
  const tab = (on: boolean, label: string, go: () => void) => (
    <button type="button" onClick={go} aria-pressed={on}
      className={cn('rounded-md px-2.5 py-1 text-xs font-medium transition-colors', on ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>{label}</button>
  )
  return (
    <div className="overflow-hidden rounded-lg border bg-background">
      <div className="flex items-center gap-1 border-b bg-muted/40 p-1">
        {tab(!code, 'Preview', () => { save(); setCode(false) })}
        {tab(code, 'Code', () => setCode(true))}
        <span className="ml-auto pr-2 text-[11px] text-muted-foreground">Markdown</span>
      </div>
      {code
        ? <Textarea autoFocus rows={rows} value={v} placeholder={placeholder} className="resize-y rounded-none border-0 font-mono text-[13px] shadow-none focus-visible:ring-0"
            onChange={e => setV(e.target.value)} onBlur={save} />
        : v.trim()
          ? <div className="prose prose-sm max-w-none prose-code:before:content-none prose-code:after:content-none px-3 py-2 dark:prose-invert" style={{ minHeight: `${rows * 1.5 + 1}rem` }}><Markdown remarkPlugins={[remarkGfm]}>{v}</Markdown></div>
          : <button type="button" onClick={() => setCode(true)} className="block w-full px-3 py-2 text-left text-sm text-muted-foreground hover:bg-muted/30" style={{ minHeight: `${rows * 1.5 + 1}rem` }}>{placeholder}</button>}
    </div>
  )
}

type Viewing = { courseId: string; phase: number; resource: number; title: string; url: string }
const tabKey = (v: Viewing) => `${v.courseId}-${v.phase}-${v.resource}`
const hostOf = (u: string) => { try { return new URL(u).host } catch { return u } }

/** One framed page. Asks the backend whether the site allows framing (and the URL to frame) before showing it. */
function Pane({ v }: { v: Viewing }) {
  const [embed, setEmbed] = useState<{ url: string; ok: boolean; pdf?: boolean } | null>(null)
  useEffect(() => {
    setEmbed(null)
    api(`/courses/${v.courseId}/embed?phase=${v.phase}&resource=${v.resource}`)
      .then(e => setEmbed(e as { url: string; ok: boolean; pdf?: boolean })).catch(() => setEmbed({ url: v.url, ok: false }))
  }, [v.courseId, v.phase, v.resource, v.url])
  return (
    <div className="relative flex-1 bg-muted/30">
      {!embed && <div className="absolute inset-0 grid place-items-center"><LoaderCircle className="size-5 animate-spin text-muted-foreground" /></div>}
      {embed?.ok && <iframe src={embed.url} title={v.title} className="size-full bg-white"
        sandbox={embed.pdf ? undefined : "allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"}
        allow="fullscreen; picture-in-picture; encrypted-media" referrerPolicy="no-referrer" />}
      {embed && !embed.ok && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div className="max-w-sm space-y-3">
            <p className="font-medium">{hostOf(v.url)} doesn’t allow being shown inside other sites.</p>
            <Button nativeButton={false} render={<a href={v.url} target="_blank" rel="noreferrer" />}><ExternalLink />Open in new tab</Button>
          </div>
        </div>
      )}
    </div>
  )
}

const MAX_COLS = 3

function WebViewer({ tabs, active, setActive, onCloseTab, onCloseAll, opened }: {
  tabs: Viewing[]; active: string; setActive: (k: string) => void; onCloseTab: (k: string) => void; onCloseAll: () => void; opened: number
}) {
  const [min, setMin] = useState(false)
  const [split, setSplit] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const tray = useRef<HTMLDivElement>(null)
  useEffect(() => { setMin(false) }, [opened])
  useEffect(() => {
    if (min) return
    const outside = (e: MouseEvent) => {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !tray.current?.contains(t)) setMin(true)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMin(true) }
    document.addEventListener('mousedown', outside); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', esc) }
  }, [min])
  const cur = tabs.find(t => tabKey(t) === active) ?? tabs[0]
  const columns = split && tabs.length > 1
  // Research mode shows at most MAX_COLS pages. Picking a hidden tab swaps it into the focused column.
  const [cols, setCols] = useState<string[]>([])
  const focused = useRef(active)
  useEffect(() => {
    setCols(c => {
      if (c.includes(active)) return c
      if (c.length < MAX_COLS) return [...c, active]
      const n = [...c]; n[Math.max(0, n.indexOf(focused.current))] = active; return n
    })
    focused.current = active
  }, [active])
  const keys = tabs.map(tabKey)
  const shown = [...new Set([...cols.filter(k => keys.includes(k)), ...keys])].slice(0, MAX_COLS)
  const hidden = tabs.length - shown.length
  const closeBtn = (k: string, title: string) => (
    <span role="button" tabIndex={0} aria-label={`Close ${title}`} onClick={e => { e.stopPropagation(); onCloseTab(k) }}
      onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); onCloseTab(k) } }}
      className="grid size-5 shrink-0 place-items-center rounded opacity-60 hover:bg-muted-foreground/15 hover:opacity-100"><X className="size-3" /></span>
  )
  return (<>
    {min && (
      <div ref={tray} role="toolbar" aria-label="Minimized pages"
        className="fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-full border bg-popover p-1 shadow-xl animate-in fade-in-0 slide-in-from-bottom-4">
        {tabs.map(t => (
          <div key={tabKey(t)} className="flex max-w-56 shrink-0 items-center rounded-full pr-1 hover:bg-muted">
            <button onClick={() => { setActive(tabKey(t)); setMin(false) }} aria-label={`Restore ${t.title}`} className="flex min-w-0 items-center gap-2 py-1.5 pl-3 text-sm">
              <Globe className="size-4 shrink-0 text-muted-foreground" /><span className="truncate font-medium">{t.title}</span>
            </button>
            {closeBtn(tabKey(t), t.title)}
          </div>
        ))}
        {tabs.length > 1 && <Button variant="ghost" size="sm" className="shrink-0 rounded-full text-muted-foreground" onClick={onCloseAll}>Close all</Button>}
      </div>
    )}
    <div ref={panel} role="dialog" aria-label="Viewer" aria-hidden={min}
      className={cn('fixed inset-3 z-40 mx-auto flex flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl transition-[opacity,transform,translate,width] duration-200 md:inset-y-6',
        columns ? 'md:w-[calc(100vw-3rem)]' : 'md:w-[70vw]',
        min ? 'pointer-events-none invisible translate-y-8 scale-95 opacity-0' : 'animate-in fade-in-0 zoom-in-95')}>
      <div className="flex items-center gap-1 border-b px-2 py-1.5">
        <div role="tablist" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map(t => {
            const k = tabKey(t), on = columns ? shown.includes(k) : k === tabKey(cur)
            return (
              <div key={k} role="tab" aria-selected={on} tabIndex={0} onClick={() => setActive(k)}
                onKeyDown={e => { if (e.key === 'Enter') setActive(k) }}
                title={columns && !on ? 'Swap into the focused column' : undefined}
                className={cn('flex max-w-56 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg py-1 pr-1 pl-2.5 text-sm hover:bg-muted',
                  on && 'bg-muted font-medium', columns && !on && 'text-muted-foreground', columns && k === active && 'ring-1 ring-primary/50')}>
                <Globe className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{t.title}</span>
                {closeBtn(k, t.title)}
              </div>
            )
          })}
        </div>
        {tabs.length > 1 && (
          <Button variant={split ? 'secondary' : 'ghost'} size="sm" onClick={() => setSplit(s => !s)} aria-pressed={split}>
            <Columns3 />Research mode{columns && hidden > 0 && <span className="text-muted-foreground">· {hidden} hidden</span>}
          </Button>
        )}
        {!columns && <Button nativeButton={false} variant="ghost" size="sm" render={<a href={cur.url} target="_blank" rel="noreferrer" />}><ExternalLink />Open in new tab</Button>}
        <Button variant="ghost" size="icon-sm" onClick={() => setMin(true)} aria-label="Minimize viewer"><Minimize2 /></Button>
        <Button variant="ghost" size="icon-sm" onClick={onCloseAll} aria-label="Close viewer"><X /></Button>
      </div>
      <div className={cn('flex min-h-0 flex-1', columns && 'divide-x overflow-x-auto')}>
        {tabs.map(t => {
          const k = tabKey(t), slot = shown.indexOf(k)
          return (
            <div key={k} style={{ order: slot }} onMouseDown={() => columns && setActive(k)}
              className={cn('flex min-w-0 flex-col', columns ? (slot < 0 ? 'hidden' : 'min-w-80 flex-1') : k === tabKey(cur) ? 'flex-1' : 'hidden')}>
              {columns && (
                <div className={cn('flex items-center gap-1.5 border-b border-t-2 border-t-transparent px-3 py-1.5 text-xs', k === active && 'border-t-primary bg-muted/50')}>
                  <span className="truncate font-medium">{t.title}</span><span className="truncate text-muted-foreground">{hostOf(t.url)}</span>
                  <a href={t.url} target="_blank" rel="noreferrer" aria-label={`Open ${t.title} in new tab`} className="ml-auto rounded p-1 opacity-60 hover:bg-muted hover:opacity-100"><ExternalLink className="size-3.5" /></a>
                  {closeBtn(k, t.title)}
                </div>
              )}
              <Pane v={t} />
            </div>
          )
        })}
      </div>
    </div>
  </>)
}

function ResourceRow({ r, onToggle, onNote, onAsk, onOpen }: { r: Resource; onToggle: (d: boolean) => void; onNote: (n: string) => void; onAsk: () => void; onOpen: () => void }) {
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

function PhaseCard({ p, i, patch, ask, view, jump }: { p: Phase; i: number; patch: (x: Patch) => void; ask: (f: Focus) => void; view: (i: number, j: number, r: Resource) => void; jump?: Jump }) {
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

type Msg = { role: 'user' | 'ai'; text: string; status?: string; model?: string; usage?: Usage; secs?: number }

export default function App() {
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [current, setCurrent] = useState<Course | null>(null)
  const [model, setModelState] = useState(() => { try { return localStorage.getItem('model') ?? '' } catch { return '' } })
  const setModel = (m: string) => { setModelState(m); try { localStorage.setItem('model', m) } catch { /* private mode */ } }
  const [providers, setProviders] = useState<Provider[]>([])
  useEffect(() => {
    fetch('/api/models').then(r => r.json()).then((ps: Provider[]) => {
      setProviders(ps)
      const ok = ps.filter(p => p.available).flatMap(p => p.models)
      setModelState(m => (ok.includes(m) ? m : ok[0] ?? m))
    }).catch(() => toast.error('Could not load models'))
  }, [])
  const [navOpen, setNavOpen] = useState(false)
  const [tutorOpen, setTutorOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [gen, setGen] = useState<Gen | null>(null)
  const [focus, setFocus] = useState<Focus | null>(null)
  const [question, setQuestion] = useState('')
  const [chat, setChat] = useState<Msg[]>([])
  const abort = useRef<AbortController | null>(null)
  const generating = !!gen && !gen.error && !gen.done
  const thinking = chat.at(-1)?.status !== undefined
  const elapsed = useElapsed(generating)
  const chatEnd = useRef<HTMLDivElement>(null)
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'end' }) }, [chat])

  useEffect(() => {
    api<Course[]>('/courses').then(setCourses).catch(e => { setCourses([]); toast.error('Could not load courses', { description: String(e) }) })
  }, [])

  const [tab, setTab] = useState('plan')
  const [jump, setJump] = useState<Jump>()
  const jumpTo = (i: number) => {
    setTab('plan'); setJump(j => ({ i, n: (j?.n ?? 0) + 1 }))
    requestAnimationFrame(() => document.getElementById(`phase-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const select = (c: Course) => { setCurrent(c); setTab('plan'); setGen(null); setNavOpen(false); setChat([]) }
  const goHome = () => { if (!generating) { setCurrent(null); setGen(null) } setNavOpen(false) }
  const stop = () => abort.current?.abort()

  const create = async (text = prompt) => {
    const ac = new AbortController(); abort.current = ac
    setCurrent(null); setPrompt('')
    setGen({ prompt: text, model, text: '', reasoning: '', status: 'Thinking' })
    const up = (f: (g: Gen) => Gen) => setGen(g => (g ? f(g) : g))
    try {
      await stream('/courses', { prompt: text, model }, e => {
        if (e.type === 'text') up(g => ({ ...g, text: g.text + e.text, status: 'Thinking' }))
        else if (e.type === 'reasoning') up(g => ({ ...g, reasoning: g.reasoning + e.text }))
        else if (e.type === 'status') up(g => ({ ...g, status: e.text }))
        else if (e.type === 'error') up(g => ({ ...g, error: e.text }))
        else if (e.type === 'usage') up(g => ({ ...g, usage: e.usage }))
        else if (e.type === 'done' && e.course) {
          const c = e.course
          up(g => ({ ...g, done: true, status: 'Course ready' }))
          setCourses(cs => [c, ...(cs ?? [])])
          const dead = c.phases.flatMap(p => p.resources).filter(r => r.link_ok === false).length
          toast.success('Course ready', { description: dead ? `${dead} link(s) look dead — marked in red.` : 'All links checked.' })
          setTimeout(() => select(c), 900)
        }
      }, ac.signal)
    } catch (e) {
      up(g => ({ ...g, error: isAbort(e) ? 'Stopped' : String(e) }))
    }
  }

  const patch = async (p: Patch) => {
    if (!current) return
    try {
      const c = await api<Course>(`/courses/${current._id}`, 'PATCH', p)
      setCurrent(c); setCourses(cs => cs?.map(x => (x._id === c._id ? c : x)) ?? null)
      if (p.note !== undefined) toast.success('Saved')
    } catch (e) { toast.error('Save failed', { description: String(e) }) }
  }

  const [sideCollapsed, setSideCollapsed] = useState(() => { try { return localStorage.getItem('sidebar') === 'collapsed' } catch { return false } })
  const toggleSide = (v: boolean) => { setSideCollapsed(v); try { localStorage.setItem('sidebar', v ? 'collapsed' : 'open') } catch { /* private mode */ } }

  const remove = async (c: Course) => {
    if (!confirm(`Delete "${c.title}"? This can't be undone.`)) return
    try { await api(`/courses/${c._id}`, 'DELETE') } catch (e) { return toast.error('Delete failed', { description: String(e) }) }
    setCourses(cs => cs?.filter(x => x._id !== c._id) ?? null); setCurrent(cur => (cur?._id === c._id ? null : cur))
    toast.success('Course deleted')
  }

  // Open links stay across course switches so research can span courses.
  const [tabs, setTabs] = useState<Viewing[]>([])
  const [activeTab, setActiveTab] = useState('')
  const [opened, setOpened] = useState(0)
  const openTab = (v: Viewing) => {
    setTabs(ts => (ts.some(t => tabKey(t) === tabKey(v)) ? ts : [...ts, v]))
    setActiveTab(tabKey(v)); setOpened(n => n + 1)
  }
  const closeTab = useCallback((k: string) => setTabs(ts => ts.filter(t => tabKey(t) !== k)), [])
  const closeAllTabs = useCallback(() => setTabs([]), [])

  const openTutor = (f: Focus | null) => {
    if (f?.label !== focus?.label) setChat([])
    setFocus(f); setTutorOpen(true)
  }

  const ask = async () => {
    if (!current || !question.trim()) return
    const ac = new AbortController(); abort.current = ac
    const q = question
    setQuestion('')
    const t0 = performance.now()
    setChat(m => [...m, { role: 'user', text: q }, { role: 'ai', text: '', status: 'Thinking', model }])
    const up = (f: (m: Msg) => Msg) => setChat(ms => [...ms.slice(0, -1), f(ms[ms.length - 1])])
    try {
      await stream(`/courses/${current._id}/ask`, { model, question: q, phase: focus?.phase, resource: focus?.resource }, e => {
        if (e.type === 'text') up(m => ({ ...m, text: m.text + e.text, status: 'Writing' }))
        else if (e.type === 'reasoning') up(m => ({ ...m, status: 'Reasoning' }))
        else if (e.type === 'error') up(m => ({ ...m, text: `${m.text}\n\n> ⚠️ ${e.text}`, status: undefined }))
        else if (e.type === 'usage') up(m => ({ ...m, usage: e.usage }))
        else if (e.type === 'done') up(m => ({ ...m, status: undefined, secs: (performance.now() - t0) / 1000 }))
      }, ac.signal)
    } catch (e) {
      up(m => ({ ...m, text: `${m.text}\n\n> ${isAbort(e) ? 'Stopped' : `⚠️ ${e}`}`, status: undefined }))
    }
  }

  const appendToNotes = (answer: string) => {
    if (!current) return
    if (!focus) return patch({ note: `${current.notes}\n\n${answer}`.trim() })
    const p = current.phases[focus.phase!]
    const old = focus.resource === undefined ? p.note : p.resources[focus.resource].note
    patch({ phase: focus.phase, resource: focus.resource, note: `${old}\n\n${answer}`.trim() })
  }

  const sidebar = (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2 px-1 font-semibold">
        <GraduationCap className="size-5" />Course Builder
        <Button variant="ghost" size="icon-sm" className="ml-auto hidden text-muted-foreground md:inline-flex" onClick={() => toggleSide(true)} aria-label="Collapse sidebar"><PanelLeftClose /></Button>
      </div>
      <Button onClick={goHome} disabled={generating}><Plus />New course</Button>
      <div className="px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Your courses</div>
      <ScrollArea className="-mx-2 min-h-0 flex-1">
        <div className="space-y-1 px-2">
          {courses === null && [0, 1, 2].map(i => <Skeleton key={i} className="h-12 w-full" />)}
          {courses?.length === 0 && <p className="px-1 text-sm text-muted-foreground">No courses yet.</p>}
          {courses?.map(c => {
            const p = pct(courseCount(c))
            return (
              <div key={c._id} className={cn('group relative rounded-lg transition-colors hover:bg-muted has-data-popup-open:bg-muted', current?._id === c._id && 'bg-muted font-medium')}>
                <button onClick={() => select(c)} className="w-full px-3 py-2 pr-9 text-left text-sm">
                  <div className="line-clamp-2">{c.title}</div>
                  <div className="mt-1.5 flex items-center gap-2"><Progress value={p} className="h-1 flex-1" /><span className="text-xs text-muted-foreground">{p}%</span></div>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`Actions for ${c.title}`}
                    className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100" />}>
                    <Ellipsis />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" side="right">
                    <DropdownMenuItem variant="destructive" onClick={() => remove(c)}><Trash2 />Delete</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )
          })}
        </div>
      </ScrollArea>
      <ThemeSelect />
    </div>
  )

  const cc = current && courseCount(current)

  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <aside className={cn('sticky top-0 hidden h-svh shrink-0 overflow-hidden border-r bg-sidebar transition-[width] duration-200 md:block', sideCollapsed ? 'w-14' : 'w-72')}>
        {sideCollapsed ? (
          <div className="flex h-full flex-col items-center gap-2 py-4">
            <Button variant="ghost" size="icon-sm" onClick={() => toggleSide(false)} aria-label="Expand sidebar"><PanelLeftOpen /></Button>
            <Button size="icon-sm" onClick={goHome} disabled={generating} aria-label="New course"><Plus /></Button>
          </div>
        ) : <div className="h-full w-72">{sidebar}</div>}
      </aside>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetHeader className="sr-only"><SheetTitle>Courses</SheetTitle></SheetHeader>
          {sidebar}
        </SheetContent>
      </Sheet>

      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/80 px-4 py-3 backdrop-blur md:hidden">
          <Button variant="ghost" size="icon-sm" onClick={() => setNavOpen(true)} aria-label="Open menu"><Menu /></Button>
          <span className="font-semibold">Course Builder</span>
        </header>

        <div className="flex justify-center">
        <div className="min-w-0 max-w-4xl flex-1 space-y-6 px-4 py-8 md:px-8">
          {gen ? (
            <div className="flex min-h-[calc(100svh-8rem)] flex-col gap-6">
              <div className="ml-auto max-w-[85%] rounded-2xl bg-muted px-4 py-2.5 text-sm">{gen.prompt}</div>
              <LiveCard gen={gen} elapsed={elapsed} onRetry={() => create(gen.prompt)} />
              <div className="sticky bottom-4 mt-auto">
                <Composer value={prompt} onChange={setPrompt} onSend={() => create()} onStop={stop} running={generating}
                  model={model} setModel={setModel} providers={providers} placeholder={generating ? 'Generating your course…' : 'Describe another course…'} />
              </div>
            </div>
          ) : !current || !cc ? (
            <div className="mx-auto flex min-h-[calc(100svh-8rem)] max-w-2xl flex-col justify-center gap-5">
              <h1 className="flex items-center justify-center gap-3 text-center text-2xl font-medium tracking-tight md:text-3xl">
                <GraduationCap className="size-8" />What do you want to learn?
              </h1>
              <Composer value={prompt} onChange={setPrompt} onSend={() => create()} onStop={stop} running={false}
                model={model} setModel={setModel} providers={providers} placeholder={EXAMPLES[0]} />
              <div className="flex flex-wrap justify-center gap-2">
                {EXAMPLES.map(ex => (
                  <Button key={ex} variant="outline" size="sm" className="h-auto max-w-full rounded-full py-1.5 font-normal text-muted-foreground" onClick={() => setPrompt(ex)}>
                    <Sparkles /><span className="truncate">{ex.length > 56 ? `${ex.slice(0, 56)}…` : ex}</span>
                  </Button>
                ))}
              </div>
              {courses?.[0] && (
                <button onClick={() => select(courses[0])} className="mx-auto flex items-center gap-3 rounded-xl border px-4 py-2 text-left transition-colors hover:bg-muted">
                  <div><div className="text-xs text-muted-foreground">Your latest course</div><div className="text-sm font-medium">{courses[0].title}</div></div>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </button>
              )}
              <p className="text-center text-xs text-muted-foreground">Courses stream live while the AI writes them. Links are checked before saving.</p>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{current.title}</h1>
                  <Button variant="ghost" size="icon-sm" onClick={() => remove(current)} aria-label="Delete course"><Trash2 /></Button>
                </div>
                <p className="text-muted-foreground">{current.summary}</p>
                <UsageLine c={current} />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ['Progress', `${pct(cc)}%`],
                  ['Resources', `${cc[0]} / ${cc[1]}`],
                  ['Phases', current.phases.length],
                  ['Hours / week', current.hours_per_week || '—'],
                ].map(([k, v]) => (
                  <Card key={k}><CardContent><div className="text-xs text-muted-foreground">{k}</div><div className="text-xl font-semibold">{v}</div></CardContent></Card>
                ))}
              </div>
              <Progress value={pct(cc)} />

              <Tabs value={tab} onValueChange={v => setTab(String(v))}>
                <div className="flex items-center justify-between gap-2">
                  <TabsList><TabsTrigger value="plan">Plan</TabsTrigger><TabsTrigger value="notes">Course notes</TabsTrigger></TabsList>
                  <Button variant="outline" size="sm" onClick={() => openTutor(null)}><MessageSquareText />Ask tutor</Button>
                </div>
                <TabsContent value="plan" className="mt-4 space-y-4">
                  {current.phases.map((p, i) => <PhaseCard key={`${current._id}-${i}`} p={p} i={i} patch={patch} ask={openTutor} view={(i, j, r) => openTab({ courseId: current._id, phase: i, resource: j, title: r.title, url: r.url })} jump={jump} />)}
                </TabsContent>
                <TabsContent value="notes" className="mt-4 space-y-3">
                  <NoteField value={current.notes} onSave={note => patch({ note })} rows={16} placeholder="Course-wide notes, weekly reviews… (markdown)" />
                  <p className="text-xs text-muted-foreground">Prompt: {current.prompt} · Generated by {current.model}</p>
                </TabsContent>
              </Tabs>
            </>
          )}
        </div>
        {current && !gen && (
          <CourseRail c={current} tab={tab} onJump={jumpTo} onTutor={() => openTutor(null)}
            onNotes={() => { setTab('notes'); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
        )}
        </div>
      </main>

      {tabs.length > 0 && <WebViewer tabs={tabs} active={activeTab} setActive={setActiveTab} onCloseTab={closeTab} onCloseAll={closeAllTabs} opened={opened} />}

      <Sheet open={tutorOpen} onOpenChange={setTutorOpen}>
        <SheetContent side="right" className="flex flex-col gap-0 overflow-hidden rounded-2xl border shadow-2xl data-[side=right]:inset-y-3 data-[side=right]:right-3 data-[side=right]:h-auto data-[side=right]:w-[calc(100%-1.5rem)] data-[side=right]:sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Tutor</SheetTitle>
            <SheetDescription>Context: {focus?.label ?? 'whole course'} · uses your notes</SheetDescription>
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1 px-4">
            <div className="space-y-4 py-2">
              {chat.length === 0 && <p className="text-sm text-muted-foreground">Try “Explain this simply”, “Quiz me on my notes”, or “What should I do this week?”</p>}
              {chat.map((m, k) => m.role === 'user' ? (
                <div key={k} className="ml-auto w-fit max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-sm">{m.text}</div>
              ) : (
                <div key={k} className="space-y-2">
                  {m.text && <div className="prose prose-sm max-w-none prose-code:before:content-none prose-code:after:content-none dark:prose-invert"><Markdown>{m.text}</Markdown></div>}
                  {m.status ? (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground"><LoaderCircle className="size-3.5 animate-spin text-sky-500" /><span className="animate-pulse">{m.status}…</span></div>
                  ) : m.text && (
                    <div className="space-y-1.5">
                      {m.model && <UsageBadges model={m.model} u={m.usage} secs={m.secs} />}
                      <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => appendToNotes(m.text)}><NotebookPen />Append to notes</Button>
                    </div>
                  )}
                </div>
              ))}
              <div ref={chatEnd} />
            </div>
          </ScrollArea>
          <div className="border-t p-3">
            <Composer value={question} onChange={setQuestion} onSend={ask} onStop={stop} running={thinking}
              model={model} setModel={setModel} providers={providers} placeholder="Ask anything…" />
          </div>
        </SheetContent>
      </Sheet>

      <Toaster richColors position="bottom-right" />
    </div>
  )
}
