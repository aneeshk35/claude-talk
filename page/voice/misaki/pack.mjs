// Packs misaki-js's word lists so they can be searched where they lie, in place of 100+ MB of JavaScript objects.
// node pack.mjs <data folder of misaki-js 0.2.0> <output folder>
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
const [from, to] = process.argv.slice(2)
const read = n => { const b = readFileSync(`${from}/${n}`); return JSON.parse(n.endsWith('.gz') ? gunzipSync(b) : b) }
const name = n => { try { readFileSync(`${from}/${n}.gz`); return n + '.gz' } catch { return n } }

// How many entries, where each one starts, then the entries in byte order: key, a zero byte, value.
function pack(entries) {
  const list = entries.map(([k, v]) => ({ k: Buffer.from(k), v: Buffer.from(v) })).sort((a, b) => Buffer.compare(a.k, b.k))
  const head = new Uint32Array(list.length + 2), parts = []; head[0] = list.length; let at = 0
  list.forEach(({ k, v }, i) => { if (k.includes(0)) throw Error('zero byte in a key'); head[i + 1] = at; parts.push(k, Buffer.of(0), v); at += k.length + 1 + v.length })
  head[list.length + 1] = at
  return Buffer.concat([Buffer.from(head.buffer), ...parts])
}
const save = (n, b) => writeFileSync(`${to}/${n}.gz`, gzipSync(b, { level: 9 }))

for (const n of ['us_gold', 'us_silver']) save(n + '.bin', pack(Object.entries(read(name(n + '.json'))).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])))

const { tags, tagdict, weights } = read(name('tagger.json')), sorted = [...tags].sort(), index = new Map(sorted.map((t, i) => [t, i]))
save('tagger.json', JSON.stringify({ tags: sorted, tagdict }))
// Each weight is one byte for the tag and four for the number.
save('tagger.bin', pack(Object.entries(weights).map(([f, ws]) => {
  const b = Buffer.alloc(Object.keys(ws).length * 5); Object.entries(ws).forEach(([t, w], i) => { b[i * 5] = index.get(t); b.writeFloatLE(w, i * 5 + 1) })
  return [f, b]
})))
