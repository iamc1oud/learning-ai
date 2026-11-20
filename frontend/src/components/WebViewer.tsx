import { useEffect, useMemo, useRef, useState } from 'react'
import { Readability } from '@mozilla/readability'
import { ExternalLink, X, Globe, Minimize2, Columns3, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { api } from '../lib/api'

export type Viewing = { courseId: string; phase: number; resource: number; title: string; url: string }
export const tabKey = (v: Viewing) => `${v.courseId}-${v.phase}-${v.resource}`
export const hostOf = (u: string) => { try { return new URL(u).host } catch { return u } }

export type Embed = { url: string; ok: boolean; pdf?: boolean; status?: number; html?: string }

/** Reader view for pages that refuse framing: Readability extracts the article (it drops the page's scripts). */
export function readerDoc(html: string, url: string): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const base = doc.createElement('base'); base.href = url; doc.head.prepend(base)
  const art = new Readability(doc).parse()
  if (!art?.content || (art.textContent ?? '').trim().length < 200) return null
  const cs = getComputedStyle(document.body), esc = (t: string) => t.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
  return `<!doctype html><html><head><meta charset="utf-8"><base href="${esc(url)}" target="_blank"><style>
body{margin:0;padding:24px 28px 48px;font:15px/1.7 ui-sans-serif,system-ui,sans-serif;background:${cs.backgroundColor};color:${cs.color};max-width:760px}
h1{font-size:1.6em;line-height:1.25}img,video{max-width:100%;height:auto}a{color:inherit;text-underline-offset:3px}
pre{overflow:auto;padding:12px;border-radius:8px;background:rgba(127,127,127,.12);font-size:13px}code{font-size:.9em}
table{border-collapse:collapse}td,th{border:1px solid rgba(127,127,127,.3);padding:4px 8px}.src{opacity:.6;font-size:12px}
</style></head><body><div class="src">Reader view · ${esc(new URL(url).host)}</div><h1>${esc(art.title ?? '')}</h1>${art.content}</body></html>`
}

/** The page's own HTML with a <base> so its relative CSS/JS/images load from the site; its scripts run. */
function fullDoc(html: string, url: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const base = doc.createElement('base'); base.href = url; base.target = '_blank'; doc.head.prepend(base)
  return '<!doctype html>' + doc.documentElement.outerHTML
}

// Scripts on, but no allow-same-origin: the copy gets an opaque origin, so it can't reach the app, its storage or cookies.
const COPY_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms'

/** One framed page. Asks the backend whether the site allows framing (and the URL to frame) before showing it. */
export function Pane({ v }: { v: Viewing }) {
  const [embed, setEmbed] = useState<Embed | null>(null)
  useEffect(() => {
    setEmbed(null)
    api(`/courses/${v.courseId}/embed?phase=${v.phase}&resource=${v.resource}`)
      .then(e => setEmbed(e as Embed)).catch(() => setEmbed({ url: v.url, ok: false }))
  }, [v.courseId, v.phase, v.resource, v.url])
  const reader = useMemo(() => (embed?.html ? readerDoc(embed.html, embed.url) : null), [embed])
  const [full, setFull] = useState(false)
  const page = useMemo(() => (full && embed?.html ? fullDoc(embed.html, embed.url) : null), [full, embed])
  const broken = embed && !embed.ok && (embed.status === 0 || (embed.status ?? 0) >= 400)
  return (
    <div className="relative flex-1 bg-muted/30">
      {!embed && <div className="absolute inset-0 grid place-items-center"><LoaderCircle className="size-5 animate-spin text-muted-foreground" /></div>}
      {embed?.ok && <iframe src={embed.url} title={v.title} className="size-full bg-white"
        sandbox={embed.pdf ? undefined : "allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"}
        allow="fullscreen; picture-in-picture; encrypted-media" referrerPolicy="strict-origin-when-cross-origin" />}
      {embed?.html && (reader || full) && <>
        <iframe srcDoc={page ?? reader ?? ''} title={v.title} className={cn('size-full', page ? 'bg-white' : 'bg-background')} sandbox={COPY_SANDBOX} />
        <Button size="xs" variant="secondary" className="absolute right-3 bottom-3 shadow" aria-pressed={full}
          onClick={() => setFull(f => !f)}>{full ? 'Reader view' : 'Full page (JS)'}</Button>
      </>}
      {embed && !embed.ok && !reader && !page && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div className="max-w-sm space-y-3">
            <p className="font-medium">{broken
              ? (embed.status ? `This link looks broken (${hostOf(v.url)} answered ${embed.status}).` : `${hostOf(v.url)} couldn’t be reached.`)
              : `${hostOf(v.url)} doesn’t allow being shown inside other sites.`}</p>
            <Button nativeButton={false} render={<a href={v.url} target="_blank" rel="noreferrer" />}><ExternalLink />Open in new tab</Button>
          </div>
        </div>
      )}
    </div>
  )
}

export const MAX_COLS = 3

export function WebViewer({ tabs, active, setActive, onCloseTab, onCloseAll, opened }: {
  tabs: Viewing[]; active: string; setActive: (k: string) => void; onCloseTab: (k: string) => void; onCloseAll: () => void; opened: number
}) {
  const [min, setMin] = useState(false)
  // Lock the page behind the open viewer so wheel/touch scrolling past a frame's end doesn't move it.
  useEffect(() => {
    if (min) return
    const root = document.documentElement, prev = root.style.overflow
    root.style.overflow = 'hidden'
    return () => { root.style.overflow = prev }
  }, [min])
  const [split, setSplit] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const tray = useRef<HTMLDivElement>(null)
  // Genie: the bottom edge pinches toward the tray first, then the whole panel funnels down into it.
  const genie = useRef<Animation | null>(null)
  const funnel = (reverse: boolean) => {
    const el = panel.current
    genie.current?.cancel(); genie.current = null
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return null
    const r = el.getBoundingClientRect(), W = r.width, H = r.height
    const tx = innerWidth / 2 - r.left, dy = innerHeight - 16 - r.bottom
    // Whole panel shrinks toward the tray (so content squashes, never gets sliced) while its sides
    // bend into S-curves that pinch to a neck at the bottom first, like a window poured into the Dock.
    el.style.transformOrigin = `${tx}px ${H}px`
    const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10)), lerp = (p: number, q: number, k: number) => p + (q - p) * k
    const f = (n: number) => n.toFixed(1)
    const frames: Keyframe[] = Array.from({ length: 41 }, (_, i) => {
      const t = i / 40, pinch = ease(t / 0.55), fall = ease((t - 0.15) / 0.85)
      const neck = W * 0.12, bl = lerp(0, tx - neck, pinch), br = lerp(W, tx + neck, pinch)
      const c1 = H * 0.45, c2 = H * 0.55
      return {
        clipPath: `path('M0,0 L${f(W)},0 C${f(W)},${f(c1)} ${f(br)},${f(c2)} ${f(br)},${f(H)} L${f(bl)},${f(H)} C${f(bl)},${f(c2)} 0,${f(c1)} 0,0 Z')`,
        transform: `translateY(${f(dy * fall)}px) scale(${lerp(1, 0.18, fall).toFixed(3)}, ${(lerp(1, 0.02, fall)).toFixed(3)})`,
        opacity: t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3,
        easing: 'linear',
      }
    })
    return (genie.current = el.animate(reverse ? frames.reverse() : frames, { duration: 650, fill: 'forwards' }))
  }
  const minimize = () => {
    if (min) return
    const a = funnel(false)
    if (a) a.onfinish = () => setMin(true); else setMin(true)
  }
  const restore = () => {
    if (!min) return
    setMin(false)
    const a = funnel(true)
    if (a) a.onfinish = () => { a.cancel(); genie.current = null }
  }
  useEffect(() => { restore() }, [opened]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (min) return
    const outside = (e: MouseEvent) => {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !tray.current?.contains(t)) minimize()
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') minimize() }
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
            <button onClick={() => { setActive(tabKey(t)); restore() }} aria-label={`Restore ${t.title}`} className="flex min-w-0 items-center gap-2 py-1.5 pl-3 text-sm">
              <Globe className="size-4 shrink-0 text-muted-foreground" /><span className="truncate font-medium">{t.title}</span>
            </button>
            {closeBtn(tabKey(t), t.title)}
          </div>
        ))}
        {tabs.length > 1 && <Button variant="ghost" size="sm" className="shrink-0 rounded-full text-muted-foreground" onClick={onCloseAll}>Close all</Button>}
      </div>
    )}
    <div ref={panel} role="dialog" aria-label="Viewer" aria-hidden={min}
      className={cn('fixed inset-3 z-40 mx-auto flex origin-bottom flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl transition-[width] duration-200 md:inset-y-6',
        columns ? 'md:w-[calc(100vw-3rem)]' : 'md:w-[70vw]',
        min ? 'pointer-events-none invisible' : 'animate-in fade-in-0 zoom-in-95')}>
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
        <Button variant="ghost" size="icon-sm" onClick={minimize} aria-label="Minimize viewer"><Minimize2 /></Button>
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
