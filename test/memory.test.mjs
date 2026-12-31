import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { parts } from '../page/voice/parts.js'
import { thin } from '../page/voice/thin.js'
import { Table, Words } from '../page/voice/misaki/src/table.js'
import { createEnglishG2P } from '../page/voice/misaki/src/index.js'

const raw = n => { const b = gunzipSync(readFileSync(new URL(`../page/voice/misaki/data/${n}.gz`, import.meta.url))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }
const plain = s => s.replace(/\s/g, '')

test('long sentences are cut where a speaker would breathe, and nothing is lost', () => {
  assert.deepEqual(parts('I changed the redirect so it keeps the query string, and the tests for that all pass now.'), ['I changed the redirect so it keeps the query string,', 'and the tests for that all pass now.'])
  assert.deepEqual(parts('There is one older test that was already failing before I started so I left it alone.').length, 1)
  assert.deepEqual(parts('Okay.'), ['Okay.']); assert.deepEqual(parts(''), [])
  for (const t of ['x'.repeat(500), 'word '.repeat(90), 'a, b, c, ' + 'word '.repeat(40), 'one, two, '.repeat(30)]) { const p = parts(t); assert.equal(plain(p.join('')), plain(t)); assert.ok(p.every(x => x.length > 0 && x.length <= 120), t.slice(0, 20)) }
})

test('packed word lists', () => {
  const gold = new Words(raw('us_gold.bin'))
  assert.equal(typeof gold.get('hello'), 'string'); assert.equal(gold.get('Hello'), gold.get('hello')); assert.equal(typeof gold.get('used'), 'object')
  for (const k of ['', 'zzzzqq', 'hell\u0000', '\uffff', 'hasOwnProperty', '__proto__']) assert.equal(gold.has(k), false, k)
  const t = new Table(raw('us_silver.bin')), read = new TextDecoder(); let last = ''
  for (let i = 0; i < t.count; i += 97) { const e = read.decode(t.bytes.subarray(t.starts[i], t.starts[i + 1])), [k, v] = e.split('\0'); assert.equal(read.decode(t.find(k)), v, k); last = k }
  assert.ok(last)
})

test('pronunciation', async () => {
  const say = await createEnglishG2P({ json: async n => JSON.parse(new TextDecoder().decode(raw(n))), binary: async n => raw(n) })('us')
  assert.equal(say('No wait, which file did you change?'), 'nˈO wˈAt, wˌɪʧ fˈIl dˈɪd ju ʧˈAnʤ?')
  assert.notEqual(say('I read it yesterday.'), ''); assert.notEqual(say('Zorblatt'), '')
})

test('a model is parted from its weights', () => {
  // field: number, bytes
  const v = n => { const o = []; do { const x = n % 128; n = Math.floor(n / 128); o.push(n ? x | 128 : x) } while (n); return Buffer.from(o) }
  const f = (n, b) => Buffer.concat([v(n * 8 + 2), v(b.length), b]), big = Buffer.alloc(5000, 9), small = Buffer.alloc(8, 3)
  const tensor = (name, b) => f(5, Buffer.concat([v(8), v(1250), v(16), v(1), f(8, Buffer.from(name)), f(9, b)]))
  const file = Buffer.concat([v(8), v(9), f(7, Buffer.concat([f(1, Buffer.from('node')), tensor('big', big), tensor('small', small)]))])
  const { outline, path } = thin(new Uint8Array(file)), o = Buffer.from(outline)
  assert.ok(o.length < 200); assert.ok(o.includes(small)); assert.ok(o.includes('node')); assert.ok(o.includes(path)); assert.ok(!o.includes(big)); assert.ok(o.includes('5000')); assert.ok(o.includes(String(file.indexOf(big))))
  assert.throws(() => thin(new Uint8Array(file.subarray(0, 3000))))
})
