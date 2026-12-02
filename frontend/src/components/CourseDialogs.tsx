import { useState } from 'react'
import { Folder, FolderPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Course } from '../lib/api'

/** Cascading folder dropdowns (one per level) plus "create folder". `course` null = closed. */
type MoveProps = {
  folders: string[]; onClose: () => void; onMove: (c: Course, folder: string) => void; onCreate: (path: string) => Promise<boolean>
}

export function MoveDialog({ course, ...props }: MoveProps & { course: Course | null }) {
  return (
    <Dialog open={!!course} onOpenChange={o => { if (!o) props.onClose() }}>
      <DialogContent>
        {/* Keyed so the draft resets to the course's folder each time it opens. */}
        {course && <MoveForm key={course._id} course={course} {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function MoveForm({ course, folders, onClose, onMove, onCreate }: MoveProps & { course: Course }) {
  const [segs, setSegs] = useState(() => (course.folder ?? '').split('/').filter(Boolean))
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState<string | null>(null)
  const all = folders.map(f => f.split('/'))
  const kids = (parent: string[]) =>
    [...new Set(all.filter(f => f.length === parent.length + 1 && parent.every((p, i) => f[i] === p)).map(f => f.at(-1)!))].sort((a, b) => a.localeCompare(b))
  // One dropdown per level: every chosen segment, plus the next level when it has subfolders.
  const levels = segs.map((_, i) => i).concat(kids(segs).length ? [segs.length] : [])

  const create = async () => {
    const n = name?.replaceAll('/', '-').trim()
    if (!n || saving) return
    setSaving(true)
    const ok = await onCreate([...segs, n].join('/'))
    setSaving(false)
    if (ok) { setSegs([...segs, n]); setName(null) }
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (name !== null) return void create() // Enter inside the name box creates, not moves
    const path = segs.join('/')
    if (path !== (course.folder ?? '')) onMove(course, path)
    onClose()
  }
  const here = segs.length ? segs.join(' › ') : 'Top level'
  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Move to folder</DialogTitle>
        <DialogDescription className="line-clamp-2">{course.title}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        {levels.length === 0 && <p className="text-muted-foreground">No folders yet — create one below.</p>}
        {levels.map(i => {
          const opts = kids(segs.slice(0, i))
          const none = i === 0 ? 'Top level' : `Stay in ${segs[i - 1]}`
          return (
            <Select key={i} items={[{ value: null, label: none }, ...opts.map(o => ({ value: o, label: o }))]} value={segs[i] ?? null}
              onValueChange={v => setSegs(v ? [...segs.slice(0, i), v as string] : segs.slice(0, i))}>
              <SelectTrigger className="w-full" style={{ marginLeft: `${i}rem`, width: `calc(100% - ${i}rem)` }} aria-label={i ? `Subfolder of ${segs[i - 1]}` : 'Folder'}>
                <Folder className="text-muted-foreground" /><SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={null}>{none}</SelectItem>
                {opts.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
              </SelectContent>
            </Select>
          )
        })}
      </div>
      {name === null ? (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setName('')}>
          <FolderPlus />{segs.length ? `New folder in ${segs.at(-1)}` : 'Create folder'}
        </Button>
      ) : (
        <div className="flex gap-2">
          <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Folder name" maxLength={60} aria-label="New folder name"
            onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setName(null) } }}
            className="h-8 min-w-0 flex-1 rounded-lg border bg-background px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
          <Button type="button" size="sm" onClick={create} disabled={!name.trim() || saving}>Add</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setName(null)}>Cancel</Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Destination: <span className="font-medium text-foreground">{here}</span></p>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit">Move</Button>
      </DialogFooter>
    </form>
  )
}

/** Yes/no confirmation with a destructive action button. */
export function ConfirmDialog({ open, title, description, action, onConfirm, onClose }: {
  open: boolean; title: string; description: React.ReactNode; action: string; onConfirm: () => void; onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button variant="destructive" onClick={() => { onConfirm(); onClose() }}>{action}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Renames the last segment of `path`; its subfolders and courses follow. `path` null = closed. */
export function RenameFolderDialog({ path, onClose, onRename }: { path: string | null; onClose: () => void; onRename: (name: string) => void }) {
  return (
    <Dialog open={path !== null} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent>{path !== null && <RenameForm key={path} path={path} onClose={onClose} onRename={onRename} />}</DialogContent>
    </Dialog>
  )
}

function RenameForm({ path, onClose, onRename }: { path: string; onClose: () => void; onRename: (name: string) => void }) {
  const old = path.split('/').at(-1)!
  const [name, setName] = useState(old)
  const clean = name.replaceAll('/', '-').trim()
  return (
    <form className="grid gap-4" onSubmit={e => { e.preventDefault(); if (clean && clean !== old) onRename(clean); onClose() }}>
      <DialogHeader>
        <DialogTitle>Rename folder</DialogTitle>
        <DialogDescription>{path.split('/').join(' › ')}</DialogDescription>
      </DialogHeader>
      <input autoFocus value={name} onChange={e => setName(e.target.value)} onFocus={e => e.target.select()} maxLength={60} aria-label="Folder name"
        className="h-9 rounded-lg border bg-background px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={!clean}>Rename</Button>
      </DialogFooter>
    </form>
  )
}
