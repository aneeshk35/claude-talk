import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const at = p => fileURLToPath(new URL(p, import.meta.url))
for (const [name, argv] of [['node', ['node', at('../relay/relay.mjs')]], ['python', ['python3', at('../relay/relay.py')]]]) test(name + ' relay serves the voice', async () => {
  const home = mkdtempSync(join(tmpdir(), 'talk-')), fake = createServer((q, r) => { r.end(Buffer.alloc(300000, 7)) }); await new Promise(r => fake.listen(0, '127.0.0.1', r))
  const child = spawn(argv[0], [argv[1], at('../page/call.html')], { env: { ...process.env, XDG_CACHE_HOME: home, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', TALK_MODEL_URL: `http://127.0.0.1:${fake.address().port}/m` } })
  child.stderr.resume(); const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  try {
    const { port, code } = JSON.parse((await lines.next()).value), base = `http://127.0.0.1:${port}`
    const page = await fetch(base + '/'); assert.equal(page.headers.get('cross-origin-embedder-policy'), 'require-corp'); assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin'); await page.text()
    const js = await fetch(base + '/voice/speak.js'); assert.equal(js.status, 200); assert.match(js.headers.get('content-type'), /javascript/); assert.match(await js.text(), /Kokoro/)
    const wasm = await fetch(base + '/voice/ort-wasm-simd-threaded.wasm'); assert.equal(wasm.headers.get('content-type'), 'application/wasm'); assert.equal((await wasm.arrayBuffer()).byteLength, 11210254)
    assert.equal(Object.keys(await (await fetch(base + '/voice/vocab.json')).json()).length, 114)
    // Only the voice's own files can be read.
    for (const p of ['/voice/', '/voice/misaki', '/voice/nope.js', '/voice/..%2fcall.html', '/voice/%2e%2e/call.html', '/voice//etc/passwd', '/voice/misaki/../../call.html']) assert.notEqual((await fetch(base + p).then(async r => { await r.arrayBuffer(); return r })).status, 200, p)
    assert.equal((await fetch(base + '/voice/model')).status, 401)
    const { key } = await (await fetch(base + '/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).json()
    // A file that is not the expected one never arrives whole, and is not kept.
    const got = await fetch(`${base}/voice/model?key=${key}`).then(async r => (await r.arrayBuffer()).byteLength, () => -1).catch(() => -1)
    assert.ok(got < 300000, 'the wrong file was withheld: ' + got)
    await new Promise(r => setTimeout(r, 200)); assert.deepEqual(existsSync(join(home, 'claude-talk')) ? readdirSync(join(home, 'claude-talk')) : [], [])
    assert.equal((await fetch(base + '/voice/vocab.json')).status, 200, 'still running')
  } finally { child.stdin.end(); child.kill(); fake.close(); fake.closeAllConnections(); rmSync(home, { recursive: true, force: true }) }
})
