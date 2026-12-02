import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Menu, PanelLeftOpen, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Toaster } from '@/components/ui/sonner'
import { cn } from '@/lib/utils'
import { type Course, type Focus, type Patch, type Provider, api, isAbort, stream } from './lib/api'
import { useElapsed, useStored } from './lib/hooks'
import { type Jump, CourseRail } from './components/CourseRail'
import { CourseView } from './components/CourseView'
import { ConfirmDialog, MoveDialog, RenameFolderDialog } from './components/CourseDialogs'
import { Composer } from './components/Composer'
import { Home } from './components/Home'
import { type Gen, LiveCard } from './components/LiveCard'
import { type FolderOp, Sidebar } from './components/Sidebar'
import { Tutor } from './components/Tutor'
import { type Viewing, tabKey, WebViewer } from './components/WebViewer'

export default function App() {
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [folders, setFolders] = useState<string[]>([])
  const [current, setCurrent] = useState<Course | null>(null)
  const [model, setModel, setModelQuiet] = useStored('model', '')
  const [providers, setProviders] = useState<Provider[]>([])
  const [side, setSide] = useStored('sidebar', 'open')
  const [navOpen, setNavOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [gen, setGen] = useState<Gen | null>(null)
  const [tab, setTab] = useState('plan')
  const [jump, setJump] = useState<Jump>()
  const [tutorOpen, setTutorOpen] = useState(false)
  const [focus, setFocus] = useState<Focus | null>(null)
  const abort = useRef<AbortController | null>(null)
  const generating = !!gen && !gen.error && !gen.done
  const elapsed = useElapsed(generating)

  useEffect(() => {
    api<Course[]>('/courses').then(setCourses).catch(e => { setCourses([]); toast.error('Could not load courses', { description: String(e) }) })
    api<string[]>('/folders').then(setFolders).catch(() => toast.error('Could not load folders'))
    api<Provider[]>('/models').then(ps => {
      setProviders(ps)
      const ok = ps.filter(p => p.available).flatMap(p => p.models)
      setModelQuiet(m => (ok.includes(m) ? m : ok[0] ?? m))
    }).catch(() => toast.error('Could not load models'))
  }, [setModelQuiet])

  const select = (c: Course) => { setCurrent(c); setTab('plan'); setGen(null); setNavOpen(false) }
  const goHome = () => { if (!generating) { setCurrent(null); setGen(null) } setNavOpen(false) }
  const jumpTo = (i: number) => {
    setTab('plan'); setJump(j => ({ i, n: (j?.n ?? 0) + 1 }))
    requestAnimationFrame(() => document.getElementById(`phase-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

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

  const patchCourse = async (id: string, p: Patch) => {
    try {
      const c = await api<Course>(`/courses/${id}`, 'PATCH', p)
      setCurrent(cur => (cur?._id === c._id ? c : cur)); setCourses(cs => cs?.map(x => (x._id === c._id ? c : x)) ?? null)
      if (p.folder !== undefined) api<string[]>('/folders').then(setFolders).catch(() => {})
      if (p.note !== undefined || p.title !== undefined || p.folder !== undefined) toast.success('Saved')
    } catch (e) { toast.error('Save failed', { description: String(e) }) }
  }
  const patch = async (p: Patch) => { if (current) await patchCourse(current._id, p) }
  /** Saves the folder (and parents) in the DB; resolves false on failure. */
  const createFolder = async (path: string) => {
    try { setFolders(await api<string[]>('/folders', 'POST', { path })); return true }
    catch (e) { toast.error('Could not create folder', { description: String(e) }); return false }
  }
  const [moving, setMoving] = useState<Course | null>(null)
  const [deleting, setDeleting] = useState<Course | null>(null)

  const [folderOp, setFolderOp] = useState<FolderOp | null>(null)
  /** Folder rename/delete moves courses server-side, so reload both lists afterwards. */
  const folderRequest = async (method: string, path: string, body?: unknown) => {
    try {
      setFolders(await api<string[]>(path, method, body))
      const cs = await api<Course[]>('/courses')
      setCourses(cs); setCurrent(cur => (cur && cs.find(x => x._id === cur._id)) ?? cur)
    } catch (e) { toast.error('Folder update failed', { description: String(e) }) }
  }
  const renameFolder = (from: string, name: string) => {
    const parent = from.split('/').slice(0, -1)
    folderRequest('PATCH', '/folders', { from, to: [...parent, name].join('/') })
  }
  const deleteFolder = (path: string) => folderRequest('DELETE', `/folders?path=${encodeURIComponent(path)}`)
  const parentName = (path: string) => path.split('/').slice(0, -1).join(' › ') || 'the top level'

  const remove = async (c: Course) => {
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

  const openTutor = (f: Focus | null) => { setFocus(f); setTutorOpen(true) }
  const appendToNotes = (answer: string) => {
    if (!current) return
    if (!focus) return patch({ note: `${current.notes}\n\n${answer}`.trim() })
    const p = current.phases[focus.phase!]
    const old = focus.resource === undefined ? p.note : p.resources[focus.resource].note
    patch({ phase: focus.phase, resource: focus.resource, note: `${old}\n\n${answer}`.trim() })
  }

  const composer = (placeholder: string, running = false) => (
    <Composer value={prompt} onChange={setPrompt} onSend={() => create()} onStop={() => abort.current?.abort()} running={running}
      model={model} setModel={setModel} providers={providers} placeholder={placeholder} />
  )
  const sidebar = (
    <Sidebar courses={courses} folders={folders} currentId={current?._id} busy={generating} onHome={goHome} onSelect={select} onRemove={setDeleting} onMove={setMoving} onFolder={setFolderOp} onCollapse={() => setSide('collapsed')} />
  )
  const collapsed = side === 'collapsed'

  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <aside className={cn('sticky top-0 hidden h-svh shrink-0 overflow-hidden border-r bg-sidebar transition-[width] duration-200 md:block', collapsed ? 'w-14' : 'w-72')}>
        {collapsed ? (
          <div className="flex h-full flex-col items-center gap-2 py-4">
            <Button variant="ghost" size="icon-sm" onClick={() => setSide('open')} aria-label="Expand sidebar"><PanelLeftOpen /></Button>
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
                <div className="sticky bottom-4 mt-auto">{composer(generating ? 'Generating your course…' : 'Describe another course…', generating)}</div>
              </div>
            ) : current ? (
              <CourseView course={current} courses={courses ?? []} tab={tab} setTab={setTab} jump={jump} patch={patch} onRemove={() => setDeleting(current)} onMove={() => setMoving(current)} onTutor={openTutor}
                onView={(i, j, r) => openTab({ courseId: current._id, phase: i, resource: j, title: r.title, url: r.url })} />
            ) : (
              <Home composer={composer} latest={courses?.[0]} onExample={setPrompt} onOpen={select} />
            )}
          </div>
          {current && !gen && (
            <CourseRail c={current} tab={tab} onJump={jumpTo} onTutor={() => openTutor(null)}
              onNotes={() => { setTab('notes'); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
          )}
        </div>
      </main>

      {tabs.length > 0 && <WebViewer tabs={tabs} active={activeTab} setActive={setActiveTab} onCloseTab={closeTab} onCloseAll={closeAllTabs} opened={opened} />}
      {current && <Tutor open={tutorOpen} onOpenChange={setTutorOpen} course={current} focus={focus} model={model} setModel={setModel} providers={providers} onAppend={appendToNotes} />}
      <MoveDialog course={moving} folders={folders} onCreate={createFolder} onClose={() => setMoving(null)} onMove={(c, folder) => patchCourse(c._id, { folder })} />
      <ConfirmDialog open={!!deleting} title="Delete course?" action="Delete" onClose={() => setDeleting(null)} onConfirm={() => deleting && remove(deleting)}
        description={`"${deleting?.title ?? ''}" and all its notes will be deleted. This can't be undone.`} />
      <RenameFolderDialog path={folderOp?.kind === 'rename' ? folderOp.path : null} onClose={() => setFolderOp(null)} onRename={name => folderOp && renameFolder(folderOp.path, name)} />
      <ConfirmDialog open={folderOp?.kind === 'delete'} title="Delete folder?" action="Delete folder" onClose={() => setFolderOp(null)} onConfirm={() => folderOp && deleteFolder(folderOp.path)}
        description={folderOp && <>"{folderOp.path.split('/').at(-1)}" and its subfolders will be deleted. Courses inside are kept and moved to {parentName(folderOp.path)}.</>} />
      <Toaster richColors position="bottom-right" />
    </div>
  )
}
