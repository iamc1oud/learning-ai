import { ChevronRight, Sparkles } from 'lucide-react'
import { Logo } from './Logo'
import { Button } from '@/components/ui/button'
import type { Course } from '../lib/api'

const EXAMPLES = [
  "I'm new to LLM inference engines. 16 weeks, 8h/week. Papers, GitHub code, build projects in Rust.",
  'Learn distributed systems from scratch in 10 weeks, 6h/week, with hands-on labs.',
  'Become productive with Rust async and Tokio in 6 weeks.',
]

/** Landing screen: the composer (passed in, so App owns prompt/model state), example prompts, and the latest course. */
export function Home({ composer, latest, onExample, onOpen }: {
  composer: (placeholder: string) => React.ReactNode; latest?: Course; onExample: (p: string) => void; onOpen: (c: Course) => void
}) {
  return (
    <div className="mx-auto flex min-h-[calc(100svh-8rem)] max-w-2xl flex-col justify-center gap-5">
      <h1 className="flex items-center justify-center gap-3 text-center text-2xl font-medium tracking-tight md:text-3xl">
        <Logo className="size-9" />What do you want to learn?
      </h1>
      {composer(EXAMPLES[0])}
      <div className="flex flex-wrap justify-center gap-2">
        {EXAMPLES.map(ex => (
          <Button key={ex} variant="outline" size="sm" className="h-auto max-w-full rounded-full py-1.5 font-normal text-muted-foreground" onClick={() => onExample(ex)}>
            <Sparkles /><span className="truncate">{ex.length > 56 ? `${ex.slice(0, 56)}…` : ex}</span>
          </Button>
        ))}
      </div>
      {latest && (
        <button onClick={() => onOpen(latest)} className="mx-auto flex items-center gap-3 rounded-xl border px-4 py-2 text-left transition-colors hover:bg-muted">
          <div><div className="text-xs text-muted-foreground">Your latest course</div><div className="text-sm font-medium">{latest.title}</div></div>
          <ChevronRight className="size-4 text-muted-foreground" />
        </button>
      )}
      <p className="text-center text-xs text-muted-foreground">Courses stream live while the AI writes them. Links are checked before saving.</p>
    </div>
  )
}
