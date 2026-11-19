import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

/** Markdown note with GitHub-style Preview/Code tabs. Code saves on blur, so typing doesn't hit the API per keystroke. */
export function NoteField({ value, onSave, rows = 3, placeholder }: { value: string; onSave: (v: string) => void; rows?: number; placeholder: string }) {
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
