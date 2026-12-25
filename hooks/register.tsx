import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Call } from '../types'
import { openCloud } from './cloud'
import { openLocal } from './local'
import { OVER, RULES, toolLabel, waitText } from './messages'
import type { FromPage, Line } from './messages'

const shown = atom({ plugin: 'talk', key: 'call' } as const, null as Call | null, { shape: 'call-1' })

// The one call this chat can have. A reload starts these over.
const now = {
  line: null as Line | null,
  id: 0, // which call this is, so a late message from an old one is ignored
  isJoined: false,
  isBriefed: false,
  wasBriefed: false, // told at least once in this call, so it has to be told when the call is over
  cut: '',
  turnId: null as string | null,
  part: 0, // a turn the person steers mid-way is several spoken parts
  tools: 0, // how many of Claude's own tools are running this moment
  asked: [] as string[], // tools Claude called in this step, by name
  isAsked: false, // it has finished asking for them, so they are running or about to
  isWaiting: false, // a prompt on screen is waiting for the person
  queue: Promise.resolve() as Promise<unknown>,
  stops: 0, // goes up each time they say stop
  pending: new Set<string>(), // words handed over whose turn has not begun
  dropped: new Set<string>(), // those of them they then said stop to
  opening: Promise.resolve() as Promise<unknown>,
  left: new Set<string>(), // commands that went on in the background when a stop came
  heard: '', // what the reply under way has said so far, for someone who joins during it
  compacting: Promise.resolve() as Promise<unknown>, // settles when a summary under way is done
  greeting: Promise.resolve('') as Promise<string>,
}

const name = () => `${now.turnId}.${now.part}`
async function note($: EngineInterface, text: string) {
  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
}

// Remembers across a reload or a restart that Claude was told it is on a call.
const briefed = async ($: EngineInterface) => `briefed.${await $.session.id()}`

// One spoken line on where the chat stands, so a call opens like a call back and not a cold start.
async function recap($: EngineInterface): Promise<string> {
  try {
    const got = await $.model.fork({
      prompt: 'The user is about to join a voice call with you about this chat. In one short spoken sentence of at most 25 words, say where things stand or what was last being worked on, then ask one short question about what to do next. Plain words, no greeting, no markdown, no file paths, nothing you are unsure of. If nothing has been discussed yet, reply only: What would you like to work on? Reply with only those words.',
    })
    const text = got.isAnswered ? got.text.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim() : ''
    return text.length > 320 ? '' : text
  } catch (error) {
    $.ui.log(`talk: no opening line: ${String(error)}`, { to: 'debug' })
    return '' // a chat with nothing in it yet has nothing to sum up
  }
}

// Stopping a turn leaves its running command going in the background, so end that too.
async function stop($: EngineInterface) {
  if (now.turnId !== null) await $.turn.abort({ turnId: now.turnId }).catch(() => undefined)
  for (let i = 0; i < 10; i += 1) {
    for (const id of now.left) {
      now.left.delete(id)
      await $.tool.call({ tool: 'TaskStop', task_id: id }).catch(error => $.ui.log(`talk: ${String(error)}`, { to: 'debug' }))
    }
    await $.clock.sleep(150)
  }
}

async function hangUp($: EngineInterface, why?: string) {
  const was = now.line
  if (!was) return
  now.line = null
  now.id += 1
  if (why !== undefined) was.send({ type: 'bye', text: why })
  const wasBriefed = now.isBriefed || now.wasBriefed
  now.isJoined = now.isBriefed = now.wasBriefed = false
  now.cut = ''
  $.ui.status(undefined)
  await update($, shown, () => null)
  void was.close().catch(() => undefined)
  if (wasBriefed) {
    // A chat that is closing can't take the note; the record left in place adds it when the chat is reopened.
    const isTold = await note($, OVER).then(() => true, () => false)
    if (isTold) await $.store.delete(await briefed($)).catch(() => undefined)
  }
}

// Hands the words to the chat, keeping track of them until their turn begins.
async function submit($: EngineInterface, text: string, wait: boolean) {
  now.pending.add(text)
  try {
    return await $.prompt.submit({ text, asUser: true, wait })
  } finally {
    now.pending.delete(text)
  }
}

async function say($: EngineInterface, text: string, stops: number) {
  await now.compacting
  if (stops !== now.stops) return // they said stop before this went in
  if (!now.isBriefed) {
    await note($, RULES)
    now.isBriefed = true
    await $.store.set(await briefed($), true)
  }
  if (now.cut) {
    await note($, `The user cut in while this was being read to them, and heard nothing after it: "${now.cut}"`)
    now.cut = ''
  }
  // A question form would hold their words back until it is answered, so a spoken answer replaces it.
  const isForm = now.isWaiting && now.asked.includes('AskUserQuestion')
  if (now.turnId !== null && !isForm && (now.tools > 0 || now.isWaiting || now.isAsked)) {
    // A tool is running, or waiting for an okay: pass the words into the work rather than killing it.
    now.part += 1
    now.line?.send({ type: 'turn', turn: name() })
    void submit($, text, false).catch(() => undefined)
    return
  }
  if (now.turnId !== null) await $.turn.abort({ turnId: now.turnId }).catch(() => undefined)
  const sent = await submit($, text, true)
  if (sent.drop !== undefined) now.line?.send({ type: 'problem', text: 'The chat didn’t take that. Have a look at it on screen.' })
}

function hear($: EngineInterface, call: number, e: FromPage) {
  if (call !== now.id || !now.line) return
  if (e.type === 'join') {
    now.isJoined = true
    $.ui.status('On a call')
    void update($, shown, c => c && { ...c, isJoined: true })
    now.line.send({ type: 'joined', k: e.k })
    const { line } = now
    void now.greeting.then(text => {
      if (call === now.id) line.send({ type: 'greet', text })
      now.greeting = Promise.resolve('') // said once; a reload later would find it out of date
    })
    if (now.turnId !== null) {
      line.send({ type: 'turn', turn: name() })
      if (now.heard) line.send({ type: 'text', turn: name(), delta: now.heard })
    }
  } else if (e.type === 'cut') now.cut = e.heard
  else if (e.type === 'say') {
    const { stops } = now
    now.queue = now.queue
      .then(() => say($, e.text, stops))
      .catch(error => {
        $.ui.log(`talk: ${String(error)}`, { to: 'debug' })
        now.line?.send({ type: 'problem', text: 'That didn’t reach the chat. Please say it again.' })
      })
  } else if (e.type === 'stop') {
    now.stops += 1
    for (const text of now.pending) now.dropped.add(text)
    void stop($).catch(() => undefined)
  } else if (e.type === 'hangup' || e.type === 'lost' || (e.type === 'gone' && now.isJoined)) {
    // A window that goes away before joining may be sorting out its microphone, so that call stays open.
    const why = e.type === 'hangup' ? undefined : 'The connection dropped, so the call ended.'
    // Anything said just before the goodbye goes in first.
    now.queue = now.queue.then(() => (call === now.id ? hangUp($, why) : undefined)).catch(() => undefined)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'talk',
      description: 'Call this chat: talk out loud, hear Claude answer, say bye to hang up',
      argumentHint: '[stop]',
      immediate: true,
    })
    // A reload ends any call, so the row above the prompt must not claim one.
    await update($, shown, () => null)
    const key = await briefed($)
    if (!now.line && (await $.store.get(key))) {
      const isTold = await note($, OVER).then(() => true, () => false)
      if (isTold) await $.store.delete(key)
    }
    return next(e)
  })

  on('command.run', { command: 'talk' }, async ($, e) => {
    const want = e.args.trim().toLowerCase()
    const isStop = /^(stop|end|off|bye|hang ?up)$/.test(want)
    if (now.line) await hangUp($, isStop ? 'You ended the call from the chat.' : 'This call moved to a new window.')
    const call = ++now.id // also calls off one that is still being set up
    if (isStop) return { text: 'Call ended.', isTextDisplayOnly: true }

    const isCloud = (await $.env.get('CLAUDE_CODE_REMOTE')) === 'true' || (await $.env.get('SSH_CONNECTION')) !== undefined
    const before = now.opening
    let done = () => {}
    now.opening = new Promise<void>(r => (done = r))
    try {
      await before
      const replaced = { text: 'That call was called off.', isTextDisplayOnly: true } as const
      if (call !== now.id) return replaced
      const got = isCloud ? { ...(await openCloud($, m => hear($, call, m))), isOpened: false } : await openLocal($, m => hear($, call, m))
      if (call !== now.id) {
        void got.line.close(true).catch(() => undefined)
        return replaced
      }
      now.line = got.line
      now.isJoined = now.isBriefed = now.wasBriefed = false
      now.stops = 0
      now.left.clear()
      now.greeting = recap($)
      const folder = (await $.session.cwd()).split(/[\\/]/).filter(Boolean).pop()
      now.line.send({ type: 'hello', where: folder ? `Claude in ${folder}` : 'Your Claude chat' })
      await update($, shown, () => ({ url: got.url, isJoined: false, isCloud }))
      void (async () => {
        await $.clock.sleep(15 * 60000)
        if (call === now.id && !now.isJoined) await hangUp($, 'Nobody joined, so the call closed.')
      })()
      if (got.isOpened) return { text: `Opening the call window. Press Join call and start talking, and say “bye” to hang up. If no window appears, open this in Chrome: ${got.url}`, isTextDisplayOnly: true }
      return { text: `Your call is ready. Open it in Chrome and press Join call: ${got.url}\nSay “bye” to hang up.`, isTextDisplayOnly: true }
    } catch (error) {
      return { text: `Couldn’t start the call. ${error instanceof Error ? error.message : String(error)}`, isTextDisplayOnly: true }
    } finally {
      done()
    }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      now.turnId = e.turnId
      now.part = now.tools = 0
      now.asked = []
      now.isAsked = false
      now.heard = ''
      now.greeting = Promise.resolve('')
      if (now.dropped.delete(e.text)) await $.turn.abort({ turnId: e.turnId }).catch(() => undefined)
      else if (now.isJoined) now.line?.send({ type: 'turn', turn: name() })
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const stream = next(e)
    if (e.agentId !== undefined) return yield* stream
    let hasText = false
    now.heard = ''
    now.asked = []
    now.isAsked = false
    for (;;) {
      const got = await stream.next()
      if (got.done) {
        // Close the paragraph, so its last sentence is spoken before the tools run.
        if (hasText && now.isJoined) now.line?.send({ type: 'text', turn: name(), delta: '\n\n' })
        if (hasText) now.heard += '\n\n'
        now.isAsked = now.asked.length > 0
        return got.value
      }
      if (got.value.kind === 'text' && got.value.text) {
        hasText = true
        now.heard += got.value.text
        if (now.isJoined) now.line?.send({ type: 'text', turn: name(), delta: got.value.text })
      }
      // A long tool call can take a while to write, so what Claude says first goes out before it.
      if (got.value.kind === 'tool') now.asked.push(got.value.name)
      if (got.value.kind === 'tool' && hasText) {
        hasText = false
        now.heard += '\n\n'
        if (now.isJoined) now.line?.send({ type: 'text', turn: name(), delta: '\n\n' })
      }
      yield got.value
    }
  })

  // Comes after the permission check, so it sees work begin and end and has no say in what is allowed.
  on('tool.run', async ($, e, next) => {
    // This mod's own calls to the call page come through here too; they are not Claude working.
    if (e.agentId !== undefined || next.origin.plugin !== 'engine') return next(e)
    if (now.isJoined) now.line?.send({ type: 'tool', label: toolLabel(e.tool) })
    const { turnId, stops } = now
    now.tools += 1
    try {
      const got = await next(e)
      const id = (got as { result?: { backgroundTaskId?: unknown } }).result?.backgroundTaskId
      if (typeof id === 'string' && stops !== now.stops) now.left.add(id)
      return got
    } finally {
      if (now.turnId === turnId) now.tools -= 1
    }
  })

  // Only reports that a prompt is up; the answer is the person's alone.
  on('session.state', ($, e, next) => {
    const isWaiting = e.status === 'waiting'
    if (isWaiting && !now.isWaiting && now.isJoined) now.line?.send({ type: 'ask', text: waitText(e.waitingFor, now.asked) })
    now.isWaiting = isWaiting
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) {
      if (now.isJoined) now.line?.send({ type: 'end', turn: name(), reason: e.reason })
      now.turnId = null
      now.tools = 0
      now.asked = []
      now.isAsked = false
    }
    return next(e)
  })

  // A summary of the chat can lose the rules of the call, so they are given again with the next words.
  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined || e.trigger === 'precompute') return next(e)
    let done = () => {}
    now.compacting = new Promise<void>(r => (done = r))
    try {
      const got = await next(e)
      if (got.messages && now.isBriefed) {
        now.isBriefed = false
        now.wasBriefed = true
      }
      return got
    } finally {
      done()
    }
  })

  // The chat's connections are already down by now, so a cloud call's words are cleared by its page instead.
  on('session.end', async ($, e, next) => {
    await hangUp($, 'The chat closed, so the call ended.')
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const call = await read($, shown)
    if (!call) return next(e)
    const { Box, Button, Link, Text } = $.ui.resolve(e)
    return (
      <Box gap="sm">
        <Text>{call.isJoined ? 'On a call with this chat.' : 'Call ready.'}</Text>
        {!call.isJoined && call.isCloud && <Link href={call.url} label="Open the call" />}
        <Button key="hang-up" label={call.isJoined ? 'Hang up' : 'Cancel'} onPress={() => hangUp($, 'You ended the call from the chat.')} />
      </Box>
    )
  })
}
