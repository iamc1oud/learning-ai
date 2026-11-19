import { Ellipsis, GraduationCap, PanelLeftClose, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { type Course, courseCount, pct } from '../lib/api'
import { ThemeSelect } from './ThemeSelect'

export function Sidebar({ courses, currentId, busy, onHome, onSelect, onRemove, onCollapse }: {
  courses: Course[] | null; currentId?: string; busy: boolean
  onHome: () => void; onSelect: (c: Course) => void; onRemove: (c: Course) => void; onCollapse: () => void
}) {
  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2 px-1 font-semibold">
        <GraduationCap className="size-5" />Course Builder
        <Button variant="ghost" size="icon-sm" className="ml-auto hidden text-muted-foreground md:inline-flex" onClick={onCollapse} aria-label="Collapse sidebar"><PanelLeftClose /></Button>
      </div>
      <Button onClick={onHome} disabled={busy}><Plus />New course</Button>
      <div className="px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Your courses</div>
      <ScrollArea className="-mx-2 min-h-0 flex-1">
        <div className="space-y-1 px-2">
          {courses === null && [0, 1, 2].map(i => <Skeleton key={i} className="h-12 w-full" />)}
          {courses?.length === 0 && <p className="px-1 text-sm text-muted-foreground">No courses yet.</p>}
          {courses?.map(c => {
            const p = pct(courseCount(c))
            return (
              <div key={c._id} className={cn('group relative rounded-lg transition-colors hover:bg-muted has-data-popup-open:bg-muted', currentId === c._id && 'bg-muted font-medium')}>
                <button onClick={() => onSelect(c)} className="w-full px-3 py-2 pr-9 text-left text-sm">
                  <div className="line-clamp-2">{c.title}</div>
                  <div className="mt-1.5 flex items-center gap-2"><Progress value={p} className="h-1 flex-1" /><span className="text-xs text-muted-foreground">{p}%</span></div>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`Actions for ${c.title}`}
                    className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100" />}>
                    <Ellipsis />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" side="right">
                    <DropdownMenuItem variant="destructive" onClick={() => onRemove(c)}><Trash2 />Delete</DropdownMenuItem>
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
}
