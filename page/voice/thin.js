// Parts an ONNX file from its weights. Handed over whole, the file is copied and unpacked inside the engine, whose memory never shrinks again;
// this way the engine gets a small outline and copies each weight once, straight to its place.
const text = new TextEncoder()
const WEIGHTS = 'weights'

function number(b, p) { let v = 0, s = 1, x; do { x = b[p++]; v += (x & 127) * s; s *= 128 } while (x > 127); return [v, p] }
function varint(n) { const o = []; do { const x = n % 128; n = Math.floor(n / 128); o.push(n ? x | 128 : x) } while (n); return Uint8Array.from(o) }
function join(list) { const o = new Uint8Array(list.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of list) { o.set(x, p); p += x.length } return o }
const field = (n, body) => join([varint(n * 8 + 2), varint(body.length), body])
const pair = (k, v) => field(13, join([field(1, text.encode(k)), field(2, text.encode(v))])) // TensorProto.external_data

function* fields(b, p, end) {
  while (p < end) {
    const at = p; let key, from, size; [key, p] = number(b, p); from = p
    const kind = key % 8
    if (kind === 0) [, p] = number(b, p)
    else if (kind === 1) p += 8
    else if (kind === 5) p += 4
    else if (kind === 2) { [size, from] = number(b, p); p = from + size }
    else throw Error('not a model file')
    if (p > end) throw Error('model cut short')
    yield { n: Math.floor(key / 8), at, from, to: p }
  }
}

/** The outline, and the name under which the engine should be given the original file for the weights. */
export function thin(b) {
  const swap = (from, to, n, change) => join([...fields(b, from, to)].map(f => f.n === n ? field(n, change(f.from, f.to)) : b.subarray(f.at, f.to)))
  const tensor = (from, to) => {
    const all = [...fields(b, from, to)], raw = all.find(f => f.n === 9) // raw_data
    if (!raw || raw.to - raw.from < 1024) return b.subarray(from, to)
    return join([...all.filter(f => f !== raw).map(f => b.subarray(f.at, f.to)), pair('location', WEIGHTS), pair('offset', String(raw.from)), pair('length', String(raw.to - raw.from)), Uint8Array.of(14 * 8, 1)]) // data_location: external
  }
  return { outline: swap(0, b.length, 7, (from, to) => swap(from, to, 5, tensor)), path: WEIGHTS } // ModelProto.graph, GraphProto.initializer
}
