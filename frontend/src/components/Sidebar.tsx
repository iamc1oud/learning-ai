import { useState } from 'react'
import { ChevronRight, Ellipsis, Folder, FolderInput, PanelLeftClose, Pencil, Plus, Trash2 } from 'lucide-react'
import { Logo } from './Logo'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { type Course, allTags, courseCount, pct } from '../lib/api'
import { ThemeSelect } from './ThemeSelect'

type Node = { name: string; path: string; kids: Map<string, Node>; courses: Course[] }

/** Folder tree from saved folder paths plus each course's path; courses keep their incoming (newest-first) order. */
function tree(courses: Course[], folders: string[]): Node {
  const root: Node = { name: '', path: '', kids: new Map(), courses: [] }
  const at = (path: string) => {
    let n = root
    for (const seg of path.split('/').filter(Boolean)) {
      if (!n.kids.has(seg)) n.kids.set(seg, { name: seg, path: n.path ? `${n.path}/${seg}` : seg, kids: new Map(), courses: [] })
      n = n.kids.get(seg)!
    }
    return n
  }
  folders.forEach(at)
  for (const c of courses) at(c.folder ?? '').courses.push(c)
  return root
}

const total = (n: Node): number => n.courses.length + [...n.kids.values()].reduce((s, k) => s + total(k), 0)

type RowProps = { currentId?: string; onSelect: (c: Course) => void; onRemove: (c: Course) => void; onMove: (c: Course) => void }
export type FolderOp = { kind: 'rename' | 'delete'; path: string }

export function Sidebar({ courses, folders, currentId, busy, onHome, onSelect, onRemove, onMove, onFolder, onCollapse }: RowProps & {
  courses: Course[] | null; folders: string[]; busy: boolean; onFolder: (op: FolderOp) => void; onHome: () => void; onCollapse: () => void
}) {
  const [tag, setTag] = useState<string | null>(null)
  const tags = allTags(courses ?? [])
  const active = tag && tags.includes(tag) ? tag : null
  const shown = active ? courses?.filter(c => c.tags?.includes(active)) : courses
  const row = { currentId, onSelect, onRemove, onMove }
  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2 px-1 font-semibold">
        <Logo />Course Builder
        <Button variant="ghost" size="icon-sm" className="ml-auto hidden text-muted-foreground md:inline-flex" onClick={onCollapse} aria-label="Collapse sidebar"><PanelLeftClose /></Button>
      </div>
      <Button onClick={onHome} disabled={busy}><Plus />New course</Button>
      <div className="px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Your courses</div>
      {tags.length > 0 && (
        <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto px-1" role="group" aria-label="Filter by tag">
          {tags.map(t => (
            <button key={t} aria-pressed={active === t} onClick={() => setTag(active === t ? null : t)}
              className={cn('rounded-full border px-2 py-0.5 text-xs transition-colors', active === t ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
              #{t}
            </button>
          ))}
        </div>
      )}
      <ScrollArea className="-mx-2 min-h-0 flex-1">
        <div className="space-y-1 px-2">
          {courses === null && [0, 1, 2].map(i => <Skeleton key={i} className="h-12 w-full" />)}
          {courses?.length === 0 && !folders.length && <p className="px-1 text-sm text-muted-foreground">No courses yet.</p>}
          {shown && <FolderBody n={tree(shown, active ? [] : folders)} row={row} onFolder={onFolder} />}
        </div>
      </ScrollArea>
      <ThemeSelect />
    </div>
  )
}

function FolderBody({ n, row, onFolder }: { n: Node; row: RowProps; onFolder: (op: FolderOp) => void }) {
  return (
    <>
      {[...n.kids.values()].sort((a, b) => a.name.localeCompare(b.name)).map(k => (
        // Native <details>: open/close state without React state.
        <details key={k.path} open className="group/folder relative">
          <summary className="peer flex cursor-pointer list-none items-center gap-1.5 rounded-lg py-1.5 pr-9 pl-2 text-sm text-muted-foreground hover:bg-muted [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 shrink-0 transition-transform group-open/folder:rotate-90" />
            <Folder className="size-4 shrink-0" />
            <span className="truncate">{k.name}</span>
            <span className="ml-auto text-xs tabular-nums">{total(k)}</span>
          </summary>
          {/* Outside <summary> so opening the menu doesn't toggle the folder. */}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`Actions for folder ${k.name}`}
              className="absolute top-1 right-1.5 opacity-0 peer-hover:opacity-100 hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100" />}>
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="right">
              <DropdownMenuItem onClick={() => onFolder({ kind: 'rename', path: k.path })}><Pencil />Rename</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => onFolder({ kind: 'delete', path: k.path })}><Trash2 />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="ml-3.5 space-y-1 border-l pl-1.5"><FolderBody n={k} row={row} onFolder={onFolder} /></div>
        </details>
      ))}
      {n.courses.map(c => <CourseRow key={c._id} c={c} {...row} />)}
    </>
  )
}

function CourseRow({ c, currentId, onSelect, onRemove, onMove }: RowProps & { c: Course }) {
  const p = pct(courseCount(c))
  return (
    <div className={cn('group relative rounded-lg transition-colors hover:bg-muted has-data-popup-open:bg-muted', currentId === c._id && 'bg-muted font-medium')}>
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
          <DropdownMenuItem onClick={() => onMove(c)}><FolderInput />Move to folder…</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => onRemove(c)}><Trash2 />Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
