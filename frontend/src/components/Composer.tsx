import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, ChevronRight, CircleCheck, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { type Provider } from '../lib/api'

/** Vela-style prompt box: Enter sends, Shift+Enter newline; Stop while running. */
/** Model picker: one collapsible section per provider, models listed by the backend (Ollama read live). */
export function ModelPicker({ providers, model, setModel }: { providers: Provider[]; model: string; setModel: (m: string) => void }) {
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

export function Composer({ value, onChange, onSend, onStop, running, model, setModel, providers, placeholder }: {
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
