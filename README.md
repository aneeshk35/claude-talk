# claude-talk

Type `/talk` in a Claude Code chat to call it. Press Join call, speak, and Claude answers out loud. What you say goes into that same chat, so Claude has everything already in it, the folder it is working in, and its usual tools. Say "bye" to hang up. Work you asked for carries on in the chat.

## Install

In a terminal:

```bash
claude plugin marketplace add aneeshk35/claude-talk
```

```bash
claude plugin install talk@claude-talk
```

Then start a new chat and type `/talk`.

![The call window: before joining, listening, working, answering, settings, and after hanging up](docs/preview.png)

## Using it

- `/talk` starts a call. `/talk stop` ends it from the chat.
- Claude opens by saying where the chat left off. That is one short request to the model each time you type `/talk`.
- Talk over Claude to cut it off. "Mm-hm" and "yeah" don't interrupt it.
- "Hold on" makes it wait; say "go on" or just start talking to carry on. "Stop" cancels what it is doing, including a command that is running.
- Code and lists stay on screen in the chat and are not read out.
- When Claude needs your approval for something, it says so, and you approve it in the chat.
- Voice, speed, and how long a pause counts as finished are under "Voice and settings". Choose "Wait until I press Send now" there to send each turn yourself.

## What it needs

- Chrome or Edge for hands-free calls. Elsewhere you may need to press once per turn, or type.
- On your own computer: Node, Bun or Python 3, to run a small local relay (127.0.0.1 only).
- In a cloud chat: the Claude artifacts connection. The first call makes one private page in your account, "Talk to this chat", and later calls reuse it.

## Claude's voice

On your own computer, in English, Claude speaks with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), an open-source voice that runs inside the call window. Pick from four under "Voice and settings": Heart (the default), Nicole, Bella and Michael.

- The first call downloads it once, 177 MB, from GitHub. It is kept in your cache folder, `~/Library/Caches/claude-talk` on a Mac or `~/.cache/claude-talk` on Linux. Delete that folder to get the space back.
- The call window uses about 650 MB of memory while Claude is talking. After a minute with nobody talking it lets the voice go and drops to about 200 MB, most of which is the browser itself. It picks the voice up again as soon as you or Claude say something, which takes a couple of seconds.
- Your computer's own voices are still in the list, marked "Computer". They need no download and little memory. Talk uses one by itself if the computer is too slow for Kokoro, or your browser is not in English.
- Cloud chats use Claude's hosted voice where there is one.

Without headphones, Kokoro is the better choice: the browser plays it, so the browser can take it back out of the microphone, and you can still cut in. A computer voice can't be removed that way in most browsers, so on loud speakers Talk listens only for a clear "stop" or "wait" until Claude has finished. You can also press Esc to cut Claude off.

## What it can and can't do in your chat

Talk never approves anything for you, and it has no say in which tools Claude may use. Its hook on tools runs after Claude Code's own permission check, so it can see that work has started or finished. Like any plugin with code, it runs with your user account's access.

## What it stores

No audio and no separate transcript. The only file it keeps is the voice described above. The call is ordinary messages in your chat. In a cloud chat the words pass through the private page's database and are deleted when the call ends. If the chat dies mid-call, the page deletes them within a few minutes, or the next `/talk` does.

Chrome sends microphone audio to Google to turn it into text. Voices marked "online" send Claude's spoken replies to the browser maker; the default is a voice on your own computer when there is one.

## Status

Tested with a simulated microphone and voice on Linux. It has not yet been tried with a real microphone, or on a Mac or Windows computer.

## Tests

`node --test test/*.test.mjs`

## License

[MIT](LICENSE). The voice files in `page/voice` have their own licenses, listed in [NOTICE.md](page/voice/NOTICE.md).
