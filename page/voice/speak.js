// Turns sentences into sound with Kokoro, in a worker so the window stays quick.
import * as ort from './ort.wasm.min.mjs'
import { fromUrl } from './misaki/src/index.js'

const at = p => new URL(p, import.meta.url).href
const RATE = 24000
let ready, vocab, sounds, session
const styles = new Map()

async function load({ key, threads }) {
  ort.env.wasm.wasmPaths = at('./'); ort.env.wasm.numThreads = threads
  const words = Promise.all([fetch(at('vocab.json')).then(r => r.json()), fromUrl(at('misaki/data/'))('us')])
  words.catch(() => {})
  const res = await fetch('/voice/model?key=' + encodeURIComponent(key))
  if (!res.ok) throw Error('model ' + res.status)
  const size = +res.headers.get('x-size'), isNew = res.headers.get('x-new') === '1', all = new Uint8Array(size), from = res.body.getReader()
  let got = 0, told = -1
  for (let x; !(x = await from.read()).done;) {
    all.set(x.value, got); got += x.value.length
    const pc = Math.floor(got / size * 100)
    if (isNew && pc !== told) postMessage({ type: 'progress', pc: told = pc, mb: Math.round(size / 1e6) })
  }
  if (got !== size) throw Error('model cut short')
  postMessage({ type: 'loading' })
  session = await ort.InferenceSession.create(all, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  [vocab, sounds] = await words
}

async function style(voice) {
  if (!styles.has(voice)) styles.set(voice, new Float32Array(await (await fetch(at(`voices/${voice}.bin`))).arrayBuffer()))
  return styles.get(voice)
}

async function make({ text, voice, speed }) {
  const t = performance.now(), all = await style(voice)
  const ids = [...sounds(text)].map(c => vocab[c]).filter(x => x !== undefined).slice(0, 509), n = ids.length
  if (!n) return { audio: new Float32Array(0), ms: 0 }
  const out = await session.run({
    tokens: new ort.Tensor('int64', BigInt64Array.from([0, ...ids, 0], BigInt), [1, n + 2]),
    style: new ort.Tensor('float32', all.slice(n * 256, n * 256 + 256), [1, 256]),
    speed: new ort.Tensor('float32', [speed], [1]),
  })
  return { audio: trim(out.audio.data), ms: performance.now() - t }
}

// The model leaves half a second of quiet around each sentence, which drags in a conversation.
function trim(a) {
  let from = 0, to = a.length
  while (from < to && Math.abs(a[from]) < .004) from++
  while (to > from && Math.abs(a[to - 1]) < .004) to--
  return a.slice(Math.max(0, from - RATE * .03), Math.min(a.length, to + RATE * .06))
}

// Seconds of work for each second of speech. The first run also warms the model up, so the second one counts.
async function pace(voice) {
  await make({ text: 'Okay.', voice, speed: 1 })
  const { audio, ms } = await make({ text: 'Okay, I am here and ready to go.', voice, speed: 1 })
  return ms / 1000 / (audio.length / RATE)
}

let line = Promise.resolve()
onmessage = ({ data: m }) => {
  if (m.type === 'load') ready = load(m).then(() => pace(m.voice)).then(pace => postMessage({ type: 'ready', pace }), e => postMessage({ type: 'failed', why: String(e?.message ?? e) }))
  else line = line.then(() => ready).then(() => make(m)).then(({ audio, ms }) => postMessage({ type: 'audio', id: m.id, audio, ms }, [audio.buffer]), e => postMessage({ type: 'audio', id: m.id, why: String(e?.message ?? e) }))
}
