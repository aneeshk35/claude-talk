// Passes messages between the call window and the mod, and serves the window its voice.
// Nothing said on a call is written to disk. The voice model is fetched once and kept in the cache folder.
// usage: node relay.mjs <page.html> ; one JSON object per line on stdin and stdout.
import { createServer } from 'node:http'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createInterface } from 'node:readline'

const page = readFileSync(process.argv[2])
const PORTS = [47853, 47854, 47855, 47856, 0] // a steady address lets the browser remember the mic permission
const key = randomBytes(24).toString('hex')
let code = randomBytes(24).toString('hex'), port = 0, n = 0, gone = null, ended = false
const VOICE = join(dirname(process.argv[2]), 'voice')
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }
const MODEL = {
  url: process.env.TALK_MODEL_URL || 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.fp16.onnx',
  size: 177464787, sha256: 'c1610a859f3bdea01107e73e50100685af38fff88f5cd8e5c56df109ec880204',
}
const cache = join(process.env.XDG_CACHE_HOME || (process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches') : process.env.LOCALAPPDATA || join(homedir(), '.cache')), 'claude-talk')
// The window has to be isolated from other sites to use more than one processor core.
const ALONE = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin', 'x-content-type-options': 'nosniff' }
let part = ''
process.on('exit', () => { if (part) rmSync(part, { force: true }) })

function sendFile(res, name) {
  const plain = join(VOICE, name), zipped = existsSync(plain + '.gz')
  if (!/^[\w-]+(?:[./][\w-]+)*$/.test(name) || !(zipped || existsSync(plain)) || !statSync(zipped ? plain + '.gz' : plain).isFile()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { ...ALONE, 'content-type': TYPES[extname(name)] || 'application/octet-stream', 'cache-control': 'no-cache', ...(zipped ? { 'content-encoding': 'gzip' } : {}) })
  createReadStream(zipped ? plain + '.gz' : plain).on('error', () => res.destroy()).pipe(res)
}

async function sendModel(res) {
  const file = join(cache, 'kokoro-v1.0.fp16.onnx'), head = { ...ALONE, 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-size': MODEL.size }
  if (existsSync(file) && statSync(file).size === MODEL.size) { res.writeHead(200, head); return createReadStream(file).on('error', () => res.destroy()).pipe(res) }
  if (part) { res.writeHead(503); return res.end() }
  part = file + '.part' + process.pid
  try {
    mkdirSync(cache, { recursive: true })
    const got = await fetch(MODEL.url)
    if (!got.ok) throw Error('HTTP ' + got.status)
    res.writeHead(200, { ...head, 'x-new': '1' })
    const disk = createWriteStream(part), hash = createHash('sha256'); let n = 0, bad = null, held = null
    disk.on('error', e => { bad = e })
    const pass = (to, x) => to.destroyed || to.write(x) ? null : new Promise(r => { const go = () => { to.off('drain', go); to.off('close', go); r() }; to.on('drain', go); to.on('close', go) })
    res.on('error', () => {})
    for await (const x of got.body) {
      if (bad || (n += x.length) > MODEL.size) throw bad || Error('too long')
      hash.update(x); await pass(disk, x)
      // The last piece waits until the whole has been checked, so the window can't use a wrong file.
      if (held) await pass(res, held)
      held = x
    }
    await new Promise(r => disk.end(r))
    if (bad || n !== MODEL.size || hash.digest('hex') !== MODEL.sha256) throw bad || Error('the voice file is not the expected one')
    renameSync(part, file); res.end(held)
  } catch (e) {
    process.stderr.write(`voice: ${e.message}\n`); rmSync(part, { force: true })
    if (res.headersSent) res.destroy(); else { res.writeHead(502); res.end() }
  } finally { part = '' }
}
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
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', ...ALONE })
    return res.end(page)
  }
  if (req.method === 'GET' && url.pathname === '/voice/model') return same(url.searchParams.get('key'), key) ? sendModel(res) : no(401)
  if (req.method === 'GET' && url.pathname.startsWith('/voice/')) return sendFile(res, url.pathname.slice(7))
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
