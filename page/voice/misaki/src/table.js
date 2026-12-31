// A word list searched where it lies, in the file's own bytes (made by pack.mjs). Added for Talk; not part of misaki-js.
const writer = new TextEncoder(), reader = new TextDecoder()

export class Table {
  /** @param {ArrayBuffer} buffer — entry count, where each entry starts, then sorted entries: key, a zero byte, value */
  constructor(buffer) {
    this.count = new Uint32Array(buffer, 0, 1)[0]
    this.starts = new Uint32Array(buffer, 4, this.count + 1)
    this.bytes = new Uint8Array(buffer, 4 * (this.count + 2))
  }

  /** The value's bytes, or undefined. */
  find(key) {
    const k = writer.encode(key), { starts, bytes } = this
    let lo = 0, hi = this.count - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, at = starts[mid]
      let i = 0
      while (i < k.length && bytes[at + i] === k[i]) i++
      // Every key ends with a zero byte, which sorts before anything a key can hold.
      const diff = i < k.length ? bytes[at + i] - k[i] : bytes[at + i]
      if (diff === 0) return bytes.subarray(at + i + 1, starts[mid + 1])
      if (diff < 0) lo = mid + 1; else hi = mid - 1
    }
  }
}

/** Pronunciations by word: text, or an object by part of speech. A word also answers to its capitalized or lower-case form. */
export class Words {
  constructor(buffer) { this.table = new Table(buffer) }
  own(k) {
    const v = this.table.find(k)
    if (!v) return undefined
    const s = reader.decode(v)
    return s[0] === '{' ? JSON.parse(s) : s
  }
  get(k) {
    const v = this.own(k)
    if (v !== undefined || typeof k !== 'string' || k.length < 2) return v
    const low = k.toLowerCase(), cap = low[0].toUpperCase() + low.slice(1).toLowerCase()
    return k === cap && k !== low ? this.own(low) : k === low && k !== cap ? this.own(cap) : undefined
  }
  has(k) { return this.get(k) !== undefined }
}
