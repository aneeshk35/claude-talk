import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
const html = readFileSync(new URL('../page/call.html', import.meta.url), 'utf8')
const Core = new Function(html.split('/* CORE:')[1].split('*/').slice(1).join('*/').split('/* END CORE')[0] + ';return Core')()

test('goodbyes hang up', () => {
  for (const s of ['bye', 'Bye!', 'ok bye', 'okay thanks bye', 'Alright, talk to you later.', 'goodbye claude', 'hang up', 'you can hang up now', "that's all for now", "OK that's it for now", 'see you later', 'thank you so much goodbye', 'bye bye'])
    assert.deepEqual(Core.farewell(s), { bye: true, rest: '' }, s)
})
test('talking about goodbyes does not hang up', () => {
  for (const s of ['thanks', "don't hang up", 'say bye to Sam for me', 'how do I say goodbye', 'make the button say goodbye', "that's all wrong", 'add a button to end the call', 'what happens when I say bye', 'the last word is bye', 'stop', "that's it", 'print hello and bye', 'I need to stand by', 'buy', 'when the user hangs up save it'])
    assert.equal(Core.farewell(s).bye, false, s)
})
test('a request that ends in bye is sent, then hangs up', () => {
  assert.deepEqual(Core.farewell('Run the tests and fix what breaks, okay thanks, bye'), { bye: true, rest: 'Run the tests and fix what breaks' })
  assert.deepEqual(Core.farewell('go ahead and ship it bye'), { bye: true, rest: 'go ahead and ship it' })
})
test('waits longer when a thought is unfinished', () => {
  const w = Core.waitMs
  assert.ok(w('I want to change the header and') > 3000)
  assert.ok(w('so what I was thinking is um') > 3000)
  assert.ok(w('yes') < 1000)
  assert.ok(w('change the header to blue') >= 1300)
  assert.ok(w('change the header to blue', 1.8) > 2400)
  assert.equal(w('change the header', 0), Infinity)
  assert.equal(w(''), Infinity)
})
test('hold, stop and backchannels', () => {
  for (const s of ['hold on', 'wait', 'let me think about it', 'um hang on a second', 'give me a minute please']) assert.ok(Core.isHold(s), s)
  for (const s of ['wait for the tests to finish', 'hold on to the old file', 'let me think of a name for the app']) assert.ok(!Core.isHold(s), s)
  for (const s of ['stop', 'no stop', 'cancel that', 'never mind']) assert.ok(Core.isStop(s), s)
  for (const s of ['stop the server', 'cancel my subscription code', 'stop using tabs']) assert.ok(!Core.isStop(s), s)
  for (const s of ['uh huh', 'yeah', 'mm hmm', 'ok', 'got it']) assert.ok(Core.isBackchannel(s), s)
  assert.ok(!Core.isBackchannel('yeah but use blue'))
})
test('its own voice is not taken for the caller', () => {
  const said = 'I found two problems in the login page. The first one is a missing check on the password field.'
  assert.ok(Core.isEcho('two problems in the login page', said))
  assert.ok(Core.isEcho('the first one is missing check on the password', said))
  assert.ok(!Core.isEcho('wait use the other file', said))
  assert.ok(!Core.isEcho('no skip that and do the signup form', said))
  assert.ok(!Core.isEcho('stop', said))
})
test('speech leaves out what only works on screen', () => {
  const s = Core.sentences('## Done\nI fixed `src/auth/login.ts:42`, e.g. the check. See [the docs](https://x.y/z).\n\n```js\nconst a = 1.\n```\n| a | b |\n|---|---|\n| c. | d |\n\n- **First** thing\n1. Second thing 🎉\n---\nOnly on screen.', true)
  assert.deepEqual(s, ['Done', 'I fixed login.ts, e.g. the check.', 'See the docs.', 'First thing', 'Second thing'])
})
test('streamed speech only ever adds sentences', () => {
  const full = 'Sure. I will look at version 3.5 of the file, i.e. the new one. It has `two parts.` Here:\n\n```sh\nnpm test. ok.\n```\nThat passed! Next *step* is yours.\n- one. two.\n---\nhidden.'
  let prev = []
  for (let i = 1; i <= full.length; i++) { const now = Core.sentences(full.slice(0, i), false); assert.deepEqual(now.slice(0, prev.length), prev, full.slice(0, i)); prev = now }
  const end = Core.sentences(full, true); assert.deepEqual(end.slice(0, prev.length), prev)
  assert.ok(!end.join(' ').includes('hidden') && !end.join(' ').includes('npm'))
})

test('a request followed by a goodbye hangs up and keeps the request', () => {
  for (const [s, rest] of [['Can you run the tests and push it, thanks, bye', 'Can you run the tests and push it'], ['Could you fix that. Thanks, bye.', 'Could you fix that'], ['If the tests pass push it bye', 'If the tests pass push it'], ["okay I'll talk to you later", '']])
    assert.deepEqual(Core.farewell(s), { bye: true, rest }, s)
  for (const s of ['what happens when users type bye', 'how do I say bye', 'should the bot reply bye']) assert.equal(Core.farewell(s).bye, false, s)
})

test('our own voice is taken off the front of what the mic heard', () => {
  const spoken = 'I looked at the login page and the tests are failing because the session token expires too early. Which one do you want?'
  assert.equal(Core.afterEcho('I looked at the login page and the tests are failing no stop use redis', spoken), 'no stop use redis')
  assert.equal(Core.afterEcho('the tests are failing because the session', spoken), '')
  assert.equal(Core.afterEcho('tests a failing because this session token', spoken), '')
  assert.equal(Core.afterEcho('use redis for that please', spoken), 'use redis for that please')
})

test('what people say is taken the way they meant it', () => {
  const kind = s => { if (Core.isHold(s)) return 'hold'; if (Core.isStop(s)) return 'stop'; const f = Core.farewell(s); return f.bye && !f.rest ? 'bye' : f.bye ? 'say+bye' : 'say' }
  for (const [want, list] of Object.entries(JSON.parse(readFileSync(new URL('./phrases.json', import.meta.url), 'utf8')))) for (const s of list) assert.equal(kind(s), want, s)
})
test('work before a goodbye is kept whole', () => {
  for (const [s, rest] of [['Read the message. Bye.', 'Read the message'], ['deploy it, see you later', 'deploy it'], ['fix the header, that\'s all, bye', 'fix the header'], ['What is the status? Bye', 'What is the status?']]) assert.deepEqual(Core.farewell(s), { bye: true, rest })
  assert.ok(Core.isParting('thanks so much')); assert.ok(!Core.isParting('thanks but check the logs')); assert.ok(!Core.isParting('no wait'))
})
test('phones that repeat themselves are heard once', () => {
  assert.equal(Core.joined(['', 'open', 'open the', 'open the readme']), 'open the readme')
  assert.equal(Core.joined(['open the readme', 'and fix it']), 'open the readme and fix it')
})
test('long text is split and nothing is lost', () => {
  const text = Array.from({ length: 300 }, (_, i) => 'word' + i).join(' '), got = Core.pieces(text, 260)
  assert.ok(got.every(x => x.length <= 260)); assert.equal(got.join(' '), text)
  assert.ok(Core.pieces('字'.repeat(600), 260).every(x => x.length <= 260))
})
test('sentences without spaces still have words', () => { assert.ok(Core.size('等一下不要改数据库') >= 3); assert.equal(Core.size('no'), 1) })

test('an answer in our own words is not our echo', () => {
  const said = ['Done.', 'Do you want me to run the tests before I commit?']
  assert.equal(Core.afterEcho('run the tests but skip the slow ones', said), 'run the tests but skip the slow ones')
  assert.equal(Core.afterEcho('no run the tests', said), 'no run the tests')
  assert.equal(Core.afterEcho('done do you want me to run', said), '')
  assert.equal(Core.afterEcho('do you want me to run the tests yes please', said), 'yes please')
})
test('long rambling input is judged quickly', () => {
  for (const u of ['thank you so much', 'thats all for now', 'okay', 'hold on', 'bye']) { const s = (u + ' ').repeat(120), t = performance.now(); for (const f of ['farewell', 'isParting', 'isHold', 'isStop', 'isResume', 'isBackchannel', 'waitMs']) Core[f](s); assert.ok(performance.now() - t < 100, u) }
})
test('written forms are said as a person would', () => {
  const S = Core.speakable
  assert.equal(S('The file is called register.tsx, and npm says v2.1.358.'), 'The file is called register dot T S X, and npm says version 2 point 1 point 358.')
  assert.equal(S('Call getUserName() in user_name.py.'), 'Call get User Name in user name dot pie.')
  assert.equal(S('It took 3.5 seconds. Then it stopped.'), 'It took 3.5 seconds. Then it stopped.')
  assert.equal(S('I use an iPhone and a MacBook.'), 'I use an iPhone and a Mac Book.')
  assert.equal(S('Done.js'), 'Done dot J S')
  assert.equal(S('Hey, how are you?'), 'Hey, how are you?')
})
test('a long first sentence starts early, and nothing is lost', () => {
  const long = 'I changed the redirect so it keeps the query string, and the tests for that all pass now.'
  assert.deepEqual(Core.firstPart(long), ['I changed the redirect so it keeps the query string,', 'and the tests for that all pass now.'])
  assert.deepEqual(Core.firstPart('Short one, really.'), ['Short one, really.'])
  assert.equal(Core.firstPart('x'.repeat(50) + ' ' + 'y'.repeat(60) + '.').length, 1)
})
test('stop and wait are found behind our own voice', () => {
  const said = 'There is one older test that was already failing before I started.'
  for (const [t, want] of [['stop', 'stop'], ['there is one older test stop', 'stop'], ['one older test that was wait', 'wait'], ['there is one older hold on', 'hold on'], ['there is one older test', ''], ["older test don't stop", ''], ['', '']]) assert.equal(Core.callIn(t, said), want, t)
  assert.equal(Core.callIn('you can tell it to stop', 'You can tell it to stop.'), '')
  assert.equal(Core.callIn('the server will now stop', 'The server will now stop.'), '')
})
