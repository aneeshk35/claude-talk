import type { EngineInterface } from 'claude-code'
import { parse } from './messages'
import type { FromPage, Line, ToPage } from './messages'

/** A call on this computer: a small relay on 127.0.0.1 and a window that opens by itself. */
export async function openLocal($: EngineInterface, hear: (e: FromPage) => void): Promise<{ line: Line; url: string; isOpened: boolean }> {
  const root = $.plugin.root
  const page = `${root}/page/call.html`
  const { sysname, runtimes } = await $.session.machine()
  const isWindows = sysname.startsWith('Windows')
  const js = runtimes.includes('node') ? 'node' : runtimes.includes('bun') ? 'bun' : null
  const tries = js
    ? [[js, `${root}/relay/relay.mjs`, page]]
    : isWindows
      ? [['py', '-3', `${root}/relay/relay.py`, page], ['python', `${root}/relay/relay.py`, page]]
      : [['python3', `${root}/relay/relay.py`, page]]

  for (const argv of tries) {
    try {
      return await start($, argv, sysname, hear)
    } catch (error) {
      $.ui.log(`talk: ${argv[0]} did not start: ${String(error)}`, { to: 'debug' })
    }
  }
  throw new Error('A call on this computer needs Node or Python, and neither one started. Install Node from nodejs.org, then type /talk again.')
}

async function start($: EngineInterface, argv: string[], sysname: string, hear: (e: FromPage) => void) {
  const { token } = await $.process.open({ argv })
  let isOver = false
  let rest = ''
  const next = async (): Promise<unknown[] | null> => {
    for (;;) {
      const piece = await $.process.read({ token })
      if (!('text' in piece) || typeof piece.text !== 'string') return null
      if ('stream' in piece && piece.stream === 'stderr') {
        $.ui.log(`talk relay: ${piece.text}`, { to: 'debug' })
        continue
      }
      const lines = (rest + piece.text).split('\n')
      rest = lines.pop() ?? ''
      const found = lines.flatMap(l => {
        try {
          return [JSON.parse(l) as unknown]
        } catch {
          return []
        }
      })
      if (found.length) return found
    }
  }

  const first = await next()
  const ready = first?.[0] as { type?: string; port?: number; code?: string } | undefined
  if (ready?.type !== 'ready') {
    await $.process.close({ token }).catch(() => undefined)
    throw new Error('the relay did not start')
  }
  void (async () => {
    try {
      for (let got = await next(); got; got = await next()) {
        for (const x of got) {
          const e = parse(x)
          if (e) hear(e)
        }
      }
    } catch {
      // The relay is gone; the call is too.
    }
    if (!isOver) hear({ type: 'lost' })
  })()

  const url = `http://127.0.0.1:${ready.port}/#${ready.code}`
  const line: Line = {
    send: (e: ToPage) => {
      if (!isOver) void $.process.send({ token, text: `${JSON.stringify(e)}\n` }).catch(() => undefined)
    },
    close: async () => {
      isOver = true
      await $.process.end({ token }).catch(() => undefined)
      await $.clock.sleep(600)
      await $.process.close({ token }).catch(() => undefined)
    },
  }
  return { line, url, isOpened: await openWindow($, sysname, url) }
}

async function openWindow($: EngineInterface, sysname: string, url: string): Promise<boolean> {
  const size = '--window-size=420,720'
  if (sysname.startsWith('Windows')) {
    // `start` shows an error box for a browser that is not there, so look first.
    for (const app of ['chrome', 'msedge']) {
      for (const hive of ['HKLM', 'HKCU']) {
        const key = `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${app}.exe`
        const isThere = await $.process.run(['reg', 'query', key, '/ve'], { timeoutMs: 5000 }).then(r => r.exitCode === 0, () => false)
        if (isThere && (await $.process.run(['cmd', '/c', 'start', '', app, `--app=${url}`, size], { timeoutMs: 10000 }).then(r => r.exitCode === 0, () => false))) return true
      }
    }
  }
  const tries =
    sysname === 'Darwin'
      ? [...['Google Chrome', 'Microsoft Edge'].map(app => ['open', '-na', app, '--args', `--app=${url}`, size]), ['open', url]]
      : sysname.startsWith('Windows')
        ? [['cmd', '/c', 'start', '', url]]
        : [['sh', '-c', 'for b in google-chrome google-chrome-stable microsoft-edge; do command -v "$b" >/dev/null && { nohup "$b" "--app=$1" "$2" >/dev/null 2>&1 & exit 0; }; done; command -v xdg-open >/dev/null && { nohup xdg-open "$1" >/dev/null 2>&1 & exit 0; }; exit 1', 'sh', url, size]]
  for (const argv of tries) {
    try {
      if ((await $.process.run(argv, { timeoutMs: 10000 })).exitCode === 0) return true
    } catch {
      // Try the next browser.
    }
  }
  return false
}
