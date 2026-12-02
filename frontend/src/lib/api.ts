

export type Resource = { title: string; url: string; kind: string; why: string; done: boolean; note: string; link_ok: boolean | null }
export type Phase = { title: string; weeks: string; goal: string; proof: string; note: string; resources: Resource[] }
export type Course = { _id: string; prompt: string; model: string; title: string; summary: string; hours_per_week: number; notes: string; phases: Phase[]; usage?: Usage | null; gen_secs?: number; folder?: string; tags?: string[] }
export type Patch = { phase?: number; resource?: number; done?: boolean; note?: string; title?: string; folder?: string; tags?: string[] }
export type Focus = { phase?: number; resource?: number; label: string }

export type Provider = { id: string; label: string; available: boolean; hint: string | null; models: string[] }
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error((await res.text()) || res.statusText)
  return res.json()
}

/** Tokens for one generation; `output` includes `thinking`. */
export type Usage = { input: number; output: number; thinking: number; cached: number }

export type StreamEvent =
  | { type: 'status' | 'text' | 'reasoning' | 'error'; text: string }
  | { type: 'usage'; usage: Usage }
  | { type: 'done'; course?: Course }

/** POSTs and feeds each server-sent `data:` JSON event to `on`. */
export async function stream(path: string, body: unknown, on: (e: StreamEvent) => void, signal: AbortSignal) {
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

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

export const count = (rs: Resource[]) => [rs.filter(r => r.done).length, rs.length] as const
export const pct = ([done, total]: readonly [number, number]) => (total ? Math.round((done / total) * 100) : 0)
export const courseCount = (c: Course) => count(c.phases.flatMap(p => p.resources))

export const fmt = (n: number) => n.toLocaleString()

export const allTags = (cs: Course[]) => [...new Set(cs.flatMap(c => c.tags ?? []))].sort((a, b) => a.localeCompare(b))
