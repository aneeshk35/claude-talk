// With a comma to stop at, 80 letters is enough. Without one a cut can be heard, so the sentence gets more room.
const SHORT = 80, LONG = 120
const JOINS = /()\s(?=(?:and|but|or|so|because|which|that|when|while|if|after|before|then|with|from|for|to|in|on)\s)/gi

/** Cuts a long sentence where a speaker would breathe: after a comma if there is one, else before a joining word, else between words. */
export function parts(text) {
  const out = []
  let rest = text.trim()
  while (rest.length > SHORT) {
    // About halves, rather than one long piece and a scrap.
    const best = (re, most) => {
      const want = rest.length > 2 * most ? most * .8 : rest.length / 2
      let at = 0
      for (const m of rest.slice(0, most + 1).matchAll(re)) { const p = m.index + m[1].length; if (p >= 20 && rest.length - p >= 20 && Math.abs(p - want) < Math.abs(at - want)) at = p }
      return at
    }
    const at = best(/([,;:])(?=\s)/g, SHORT) || best(/([,;:])(?=\s)/g, LONG) || (rest.length > LONG && (best(JOINS, LONG) || best(/()\s/g, LONG) || LONG))
    if (!at) break
    out.push(rest.slice(0, at).trim()); rest = rest.slice(at).trim()
  }
  if (rest) out.push(rest)
  return out
}
