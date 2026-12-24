import type { EngineInterface } from 'claude-code'
import { parse } from './messages'
import type { FromPage, Line, ToPage } from './messages'

const SERVER = 'claude-artifacts'
const TITLE = 'Talk to this chat'
const NEEDS = {
  db: { rules: [{ path: '', read: 'owner', write: 'owner' }] },
  speech: {},
  microphone: {},
  tts: {},
  dictation: {},
}
type Row = { id: string; version: number; data: Record<string, unknown> }

/**
 * A call to a chat that runs in the cloud. The window is a page private to the
 * person, and its small database, which only they can read, carries the words.
 */
export async function openCloud($: EngineInterface, hear: (e: FromPage) => void): Promise<{ line: Line; url: string }> {
  const connected = await $.mcp.connect(SERVER)
  if (!connected.isConnected) throw new Error('Calls to a cloud chat need the Claude artifacts connection, and this chat does not have it.')

  const ask = async (tool: string, args: Record<string, unknown>) => {
    const r = await $.mcp.call(connected.server, tool, args)
    const text = r.content.map(b => ('text' in b && typeof b.text === 'string' ? b.text : '')).join('\n')
    if (r.isError) throw new Error(text.slice(0, 300) || `${tool} failed`)
    return { text, main: (r.structuredContent ?? objects(text)[0] ?? {}) as Record<string, unknown> }
  }
  const { slug, url } = await page($, ask)
  const rows = async (tool: string, args: Record<string, unknown>) => objects((await ask(tool, { slug, ...args })).text).filter(isRow)
  const write = (ops: Record<string, unknown>[], idempotencyKey?: string) => ask('db_write', { slug, ops, ...(idempotencyKey ? { idempotencyKey } : {}) })

  const wipe = async (id: string) => {
    // The call's own document goes last, so an interrupted clean-up is found again.
    for (;;) {
      const [up, down, calls] = await Promise.all([
        rows('db_list', { collection: `calls/${id}/up`, limit: 100 }),
        rows('db_list', { collection: `calls/${id}/down`, limit: 100 }),
        rows('db_list', { collection: 'calls' }),
      ])
      const old = [...up.map(d => ({ path: `calls/${id}/up/${d.id}`, v: d.version })), ...down.map(d => ({ path: `calls/${id}/down/${d.id}`, v: d.version }))]
      const isLast = old.length < 50
      const doc = calls.find(d => d.id === id)
      if (isLast && doc) old.push({ path: `calls/${id}`, v: doc.version })
      if (old.length) await write(old.slice(0, 50).map(o => ({ op: 'delete', path: o.path, ifVersion: o.v })))
      if (isLast) return
      await $.clock.sleep(1500)
    }
  }

  const now = await $.clock.now()
  const id = `c${[...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('')}`
  await write([{ op: 'set', path: `calls/${id}`, data: { at: now } }])
  void (async () => {
    // Clear what a call that never ended properly left behind. A live one is stamped every minute.
    for (const d of await rows('db_list', { collection: 'calls' })) if (d.id !== id && now - Number(d.data.at) > 5 * 60e3) await wipe(d.id)
  })().catch(() => undefined)

  let isOver = false
  let n = 0
  let batch = 0
  let waiting: ToPage[] = []
  let wake = () => {}
  let stamp = null as { v: number; at: number } | null
  // One writer for the whole call. A write made from inside a turn's own hook would
  // be cancelled with that turn, so hooks only add to the list and this loop sends it.
  const writer = (async () => {
    for (;;) {
      if (!waiting.length && !(stamp && !isOver)) {
        if (isOver) return
        await new Promise<void>(done => (wake = done))
        continue
      }
      const ops: Record<string, unknown>[] = []
      if (stamp) ops.push({ op: 'set', path: `calls/${id}`, data: { at: stamp.at }, ifVersion: stamp.v })
      stamp = null
      if (waiting.length) {
        n += 1
        ops.push({ op: 'set', path: `calls/${id}/down/${n}`, data: { n, ev: squash(waiting) } })
      }
      waiting = []
      // Words are never given up on while the call lasts: a gap would leave the page waiting for an ending.
      batch += 1
      let key = `${id}-${batch}-a`
      for (let i = 0; ; i += 1) {
        try {
          // The key makes a retry safe when the first try was saved and only its answer was lost.
          if (ops.length) await write(ops, key)
          break
        } catch {
          // The stamp can wait for the next minute; the words can't.
          if (ops[0]?.path === `calls/${id}`) {
            ops.shift()
            key = `${id}-${batch}-b`
          }
          if (!ops.length || (isOver && i > 2)) break
          await $.clock.sleep(Math.min(5000, 500 * 2 ** i))
        }
      }
      if (!isOver) await $.clock.sleep(150) // gathers the next few words into one write
    }
  })()

  void (async () => {
    let last = 0
    let fails = 0
    let heardAt = now
    let stampedAt = now
    while (!isOver) {
      try {
        const got = await rows('db_query', { collection: `calls/${id}/up`, where: [{ field: 'n', op: '>', value: last }], orderBy: 'n', limit: 50 })
        fails = 0
        for (const d of got) {
          last = Math.max(last, Number(d.data.n) || 0)
          const e = parse(d.data.ev)
          if (e) hear(e)
        }
        const t = await $.clock.now()
        if (got.length) heardAt = t
        // The page checks in every 25 seconds, so this long without a word means it is closed.
        if (last && t - heardAt > 90000) return hear({ type: 'gone' })
        if (t - stampedAt > 60000) {
          stampedAt = t
          const { main } = await ask('db_get', { slug, path: `calls/${id}` })
          if (main.exists === false) return hear({ type: 'lost' })
          stamp = { v: Number(main.version), at: t }
          wake()
        }
        await $.clock.sleep(!last ? 900 : t - heardAt > 60000 ? 1200 : 450)
      } catch {
        fails += 1
        if (fails > 8) return hear({ type: 'lost' })
        await $.clock.sleep(Math.min(8000, 600 * 2 ** fails))
      }
    }
  })()

  return {
    url: `${url}#${id}`,
    line: {
      send: e => {
        if (isOver) return
        waiting.push(e)
        wake()
      },
      close: async isQuick => {
        isOver = true
        wake()
        await writer.catch(() => undefined)
        // Long enough for the page to hear the last word, then nothing of the call is kept.
        if (!isQuick) await $.clock.sleep(4000)
        // Clearing the call is also what tells a page that missed the goodbye that it is over, so keep at it.
        for (let i = 0; i < 12; i += 1) {
          try {
            return await wipe(id)
          } catch {
            await $.clock.sleep(Math.min(30000, 1000 * 2 ** i))
          }
        }
      },
    },
  }
}

/** Finds the person's call page, makes it the first time, and updates it when the mod has a newer one. */
async function page($: EngineInterface, ask: (tool: string, args: Record<string, unknown>) => Promise<{ text: string; main: Record<string, unknown> }>) {
  const content = String(await $.fs.read(`${$.plugin.root}/page/call.html`))
  const mark = await digest(content)
  const listed = (await ask('list_artifacts', { query: TITLE })).main.artifacts
  const mine = (Array.isArray(listed) ? listed : []).find(a => a.title === TITLE && a.rel === 'mine' && !a.soft_deleted)
  if (mine) {
    const slug = String(mine.slug)
    const got = await ask('db_get', { slug, path: 'meta/page' }).catch(() => null)
    const row = got && objects(got.text).find(o => typeof o.mark === 'string' || typeof (o.data as { mark?: unknown } | undefined)?.mark === 'string')
    const has = row ? (row.mark ?? (row.data as { mark: string }).mark) : null
    if (has === mark) return { slug, url: String(mine.url) }
    const sent = await ask('publish_version', { slug, base_version: mine.version, content })
    await declare(ask, slug, String(sent.main.version), mark)
    return { slug, url: String(mine.url) }
  }
  const made = (await ask('publish_version', { title: TITLE, icon: 'phone', content })).main
  await declare(ask, String(made.slug), String(made.version), mark)
  return { slug: String(made.slug), url: String(made.url) }
}

async function declare(ask: (tool: string, args: Record<string, unknown>) => Promise<unknown>, slug: string, version: string, mark: string) {
  await ask('declare_capabilities', { slug, base_version: version, capabilities: NEEDS })
  const old = (await ask('db_get', { slug, path: 'meta/page' })) as { main: Record<string, unknown> }
  const v = Number(old.main.version)
  await ask('db_write', { slug, ops: [{ op: 'set', path: 'meta/page', data: { mark }, ...(old.main.exists && v ? { ifVersion: v } : {}) }] })
}

/** Every line of a result that is one JSON object; the store answers one document per line. */
export function objects(text: string): Record<string, unknown>[] {
  return text.split('\n').flatMap(l => {
    if (!l.startsWith('{')) return []
    try {
      return [JSON.parse(l) as Record<string, unknown>]
    } catch {
      return []
    }
  })
}
const isRow = (x: Record<string, unknown>): x is Row => typeof x.id === 'string' && typeof x.version === 'number' && typeof x.data === 'object' && x.data !== null

/** Joins neighbouring pieces of text, so a fast reply is a few writes and not hundreds. */
export function squash(list: ToPage[]): ToPage[] {
  const out: ToPage[] = []
  for (const e of list) {
    const p = out[out.length - 1]
    if (e.type === 'text' && p?.type === 'text' && p.turn === e.turn) out[out.length - 1] = { ...p, delta: p.delta + e.delta }
    else out.push(e)
  }
  return out
}

async function digest(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')
}
