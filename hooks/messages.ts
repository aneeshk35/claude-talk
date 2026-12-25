// What passes between the call window and the chat.
export type FromPage =
  | { type: 'join'; k: string }
  | { type: 'beat' | 'hangup' | 'stop' | 'gone' }
  | { type: 'lost' } // the connection itself died; never sent by the window
  | { type: 'say'; text: string }
  | { type: 'cut'; heard: string }

export type ToPage =
  | { type: 'hello'; where: string }
  | { type: 'joined'; k: string }
  | { type: 'greet'; text: string }
  | { type: 'turn'; turn: string }
  | { type: 'text'; turn: string; delta: string }
  | { type: 'tool'; label: string }
  | { type: 'ask'; text: string }
  | { type: 'end'; turn: string; reason: string }
  | { type: 'problem'; text: string }
  | { type: 'bye'; text?: string }

export type Line = { send: (e: ToPage) => void; close: (isQuick?: boolean) => Promise<void> }

const PLAIN = ['beat', 'hangup', 'stop', 'gone'] as const

/** Checks a message from the window: it is input from outside, so nothing else gets through. */
export function parse(x: unknown): FromPage | null {
  if (typeof x !== 'object' || x === null) return null
  const m = x as Record<string, unknown>
  const plain = PLAIN.find(t => t === m.type)
  if (plain) return { type: plain }
  if (m.type === 'join') return { type: 'join', k: typeof m.k === 'string' ? m.k.slice(0, 40) : '' }
  if (m.type === 'say' && typeof m.text === 'string' && m.text.trim()) return { type: 'say', text: m.text.trim().slice(0, 20000) }
  if (m.type === 'cut' && typeof m.heard === 'string') return { type: 'cut', heard: m.heard.slice(0, 500) }
  return null
}

export const RULES = `The user is now on a live voice call with you, inside this same conversation. Their messages are speech turned into text, and your replies are read aloud to them as you write.
- Speak like a person on the phone. Answer first, in one to three short sentences. Go longer only if they ask you to.
- No headings, lists, tables, code, links or file paths in what you say. No filler, no praise, no repeating their question, no "anything else?".
- If they need something they can only read, such as code or a list, put it after a line holding only ---. Nothing after that line is read aloud, so mention that it's in the chat.
- Before any work that takes more than a moment, say in one short sentence what you are about to do, then do it with your usual tools and care. When it is done, say what happened in a sentence or two, including anything that failed.
- Speech recognition mishears. Guess sensibly from this conversation and folder, and ask one short question if a mistake would matter. Before anything that deletes, overwrites, sends, publishes or spends, say exactly what you will do and wait for a clear yes.
- Ask questions out loud, one at a time, never with a form.
- They can cut you off at any point. If they do, drop what you were saying and follow them. If you were in the middle of work, take in what they said and carry on with it, unless they told you to stop.
- They hang up by saying bye. The call window handles it.`

export const OVER = 'The voice call has ended. Go back to normal written replies. Finish any work that was asked for on the call and report it here in the chat.'

export function toolLabel(tool: string): string {
  if (/^(Read|Glob|Grep|LS|NotebookRead)$/.test(tool)) return 'Looking through the files'
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return 'Changing a file'
  if (/^(Bash|PowerShell|Monitor)$/.test(tool)) return 'Running a command'
  if (/^(WebSearch|WebFetch)$/.test(tool)) return 'Looking it up online'
  if (/^(Agent|Task|Workflow)$/.test(tool)) return 'Getting some help with this'
  const app = /^mcp__(.+?)__/.exec(tool)?.[1]
  return app ? `Using ${app.replace(/^claude_ai_/, '').replace(/[_-]+/g, ' ')}` : 'Working on it'
}

/** What to say when a prompt on screen is waiting for the person. */
export function waitText(waitingFor: string | undefined, tools: string[]): string {
  if (tools.includes('AskUserQuestion')) return 'I have a question for you on screen, in the chat. Answer it there, or just tell me.'
  if (waitingFor !== 'permission prompt') return 'Something in the chat is waiting for you on screen.'
  const kinds = new Set(tools.map(toolLabel))
  const [only] = kinds
  return kinds.size === 1 && only && only !== 'Working on it'
    ? `I need your okay on screen, in the chat, for this: ${only.charAt(0).toLowerCase()}${only.slice(1)}.`
    : 'I need your okay on screen, in the chat.'
}
