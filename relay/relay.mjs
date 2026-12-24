// Passes messages between the call window and the mod. Holds nothing on disk.
// usage: node relay.mjs <page.html> ; one JSON object per line on stdin and stdout.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createInterface } from 'node:readline'

const page = readFileSync(process.argv[2])
const PORTS = [47853, 47854, 47855, 47856, 0] // a steady address lets the browser remember the mic permission
const key = randomBytes(24).toString('hex')
let code = randomBytes(24).toString('hex'), port = 0, n = 0, gone = null, ended = false
const log = [], listeners = new Set()
const out = o => process.stdout.write(JSON.stringify(o) + '\n')
const same = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

// A request that makes no sense is refused; it must never bring the call down.
const server = createServer((req, res) => { answer(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end() }) })
async function answer(req, res) {
  const here = `127.0.0.1:${port}`
  const no = s => { res.writeHead(s); res.end() }
  // Other websites, and other names pointed at this machine, are turned away.
  if (req.headers.host !== here || (req.headers.origin && req.headers.origin !== `http://${here}`)) return no(403)
  const url = new URL(req.url, 'http://127.0.0.1')
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff' })
    return res.end(page)
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    if (!same(url.searchParams.get('key'), key)) return no(401)
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write(':\n\n')
    const last = +(req.headers['last-event-id'] || 0)
    for (const [i, line] of log) if (i > last) res.write(`id: ${i}\ndata: ${line}\n\n`)
    listeners.add(res); clearTimeout(gone)
    res.on('close', () => { listeners.delete(res); if (!listeners.size && !ended) { clearTimeout(gone); gone = setTimeout(() => out({ type: 'gone' }), 12000) } })
    return
  }
  if (req.method !== 'POST' || !/^application\/json/.test(req.headers['content-type'] || '')) return no(404)
  let body = ''
  for await (const c of req) { body += c; if (body.length > 100000) return no(413) }
  let msg; try { msg = JSON.parse(body) } catch { return no(400) }
  if (typeof msg !== 'object' || msg === null) return no(400)
  if (url.pathname === '/join') {
    if (!code || !same(msg.code, code)) return no(401)
    code = '' // the link works once
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ key }))
  }
  if (url.pathname === '/say') { if (!same(req.headers['x-talk-key'], key)) return no(401); out(msg); return no(204) }
  no(404)
}
server.on('error', e => { if (e.code === 'EADDRINUSE' && PORTS.length) listen(); else { out({ type: 'failed', text: e.message }); process.exit(1) } })
server.on('listening', () => { port = server.address().port; out({ type: 'ready', port, code }) })
const listen = () => server.listen(PORTS.shift(), '127.0.0.1')
listen()

const heart = setInterval(() => { for (const r of listeners) r.write(':\n\n') }, 15000)
const input = createInterface({ input: process.stdin })
input.on('line', line => { log.push([++n, line]); if (log.length > 500) log.shift(); for (const r of listeners) r.write(`id: ${n}\ndata: ${line}\n\n`) })
input.on('close', () => { ended = true; clearInterval(heart); for (const r of listeners) r.end(); setTimeout(() => process.exit(0), 200) })
