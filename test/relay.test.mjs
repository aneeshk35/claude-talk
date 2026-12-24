import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
const at = p => fileURLToPath(new URL(p, import.meta.url))
const raw = (port, method, path, headers = {}, body = '') => new Promise((ok, no) => { const r = request({ host: '127.0.0.1', port, method, path, headers }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => ok({ status: res.statusCode, body: b })) }); r.on('error', no); r.end(body) })
for (const [name, argv] of [['node', ['node', at('../relay/relay.mjs')]], ['python', ['python3', at('../relay/relay.py')]]]) test(name + ' relay', async () => {
  const child = spawn(argv[0], [argv[1], at('../page/call.html')]), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  child.stderr.pipe(process.stderr)
  const next = async () => JSON.parse((await lines.next()).value), J = { 'content-type': 'application/json' }
  try {
    const { port, code } = await next()
    // Nothing a stranger sends may bring the call down.
    await raw(port, 'GET', '//', { origin: 'https://evil.test' })
    await raw(port, 'GET', '//')
    await raw(port, 'POST', '/join', J, 'null')
    await new Promise(ok => { const r = request({ host: '127.0.0.1', port, method: 'POST', path: '/say', headers: { ...J, 'content-length': 500 } }); r.on('error', ok); r.write('{'); setTimeout(() => { r.destroy(); ok() }, 80) })
    assert.match((await raw(port, 'GET', '/')).body, /Join call/)
    assert.equal((await raw(port, 'GET', '/', { host: 'evil.test:' + port })).status, 403)
    assert.equal((await raw(port, 'POST', '/join', { ...J, origin: 'https://evil.test' }, JSON.stringify({ code }))).status, 403)
    assert.equal((await raw(port, 'POST', '/join', J, '{"code":"nope"}')).status, 401)
    const { key } = JSON.parse((await raw(port, 'POST', '/join', J, JSON.stringify({ code }))).body)
    assert.equal((await raw(port, 'POST', '/join', J, JSON.stringify({ code }))).status, 401, 'link works once')
    assert.equal((await raw(port, 'POST', '/say', J, '{"type":"say"}')).status, 401)
    assert.equal((await raw(port, 'GET', '/events?key=x')).status, 401)
    assert.equal((await raw(port, 'POST', '/say', { ...J, 'x-talk-key': key }, '{"type":"say","text":"héllo"}')).status, 204)
    assert.deepEqual(await next(), { type: 'say', text: 'héllo' })
    child.stdin.write('{"type":"a"}\n{"type":"b"}\n'); await new Promise(r => setTimeout(r, 200))
    const seen = await new Promise(ok => { const r = request({ host: '127.0.0.1', port, path: '/events?key=' + key, headers: { 'last-event-id': '1' } }, res => { let b = ''; res.on('error', () => {}); res.on('data', c => { b += c; if (b.includes('"b"')) { ok(b); r.destroy() } }) }); r.on('error', () => {}); r.end() })
    assert.ok(!seen.includes('"a"'), 'a reconnect gets only what it missed')
    const ended = new Promise(r => child.on('exit', r)); child.stdin.end(); await ended
  } finally { child.kill() }
})
