import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import { LoaderCircle, NotebookPen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { type Course, type Focus, type Provider, type Usage, isAbort, stream } from '../lib/api'
import { Composer } from './Composer'
import { UsageBadges } from './UsageBadges'

type Msg = { role: 'user' | 'ai'; text: string; status?: string; model?: string; usage?: Usage; secs?: number }

/** Chat about the course (or one phase/resource). The chat resets when the course or focus changes. */
export function Tutor({ open, onOpenChange, course, focus, model, setModel, providers, onAppend }: {
  open: boolean; onOpenChange: (o: boolean) => void; course: Course; focus: Focus | null
  model: string; setModel: (m: string) => void; providers: Provider[]; onAppend: (answer: string) => void
}) {
  const [question, setQuestion] = useState('')
  const [chat, setChat] = useState<Msg[]>([])
  const abort = useRef<AbortController | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const thinking = chat.at(-1)?.status !== undefined
  useEffect(() => { setChat([]) }, [course._id, focus?.label])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [chat])

  const ask = async () => {
    if (!question.trim()) return
    const ac = new AbortController(); abort.current = ac
    const q = question, t0 = performance.now()
    setQuestion('')
    setChat(m => [...m, { role: 'user', text: q }, { role: 'ai', text: '', status: 'Thinking', model }])
    const up = (f: (m: Msg) => Msg) => setChat(ms => [...ms.slice(0, -1), f(ms[ms.length - 1])])
    try {
      await stream(`/courses/${course._id}/ask`, { model, question: q, phase: focus?.phase, resource: focus?.resource }, e => {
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

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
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
                    <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => onAppend(m.text)}><NotebookPen />Append to notes</Button>
                  </div>
                )}
              </div>
            ))}
            <div ref={end} />
          </div>
        </ScrollArea>
        <div className="border-t p-3">
          <Composer value={question} onChange={setQuestion} onSend={ask} onStop={() => abort.current?.abort()} running={thinking}
            model={model} setModel={setModel} providers={providers} placeholder="Ask anything…" />
        </div>
      </SheetContent>
    </Sheet>
  )
}
