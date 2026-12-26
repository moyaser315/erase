# erase

> **Find your eras. Erase the rest.**

`erase` is a desktop app for Mac. It reads your X (Twitter) archive, shows what you have posted about over the years, and helps you clean up the posts that no longer fit who you are now. Everything runs on your computer.

> **Status:** first release coming soon. Tested on Macs with Apple silicon. Windows and Linux builds are on the way but not tested yet.

![Your story: numbers, eras and your main topics](docs/images/story.png)

## What it does

- **Your story.** A short summary of your account: your busiest years, how your tone and language mix changed, the words you stopped using and the ones you started using. Press **Share my story** to save a picture card (My eras, Top topics, My hours, Then vs now) for X or Instagram. It has counts and topic names only, never your posts.
- **Find your eras.** See how your topics changed over time, for example "Uni shitposter (2021–23) → Builder (2024–)".
- **Topics found for you.** Right away, erase groups your posts and names each group from a built-in list of common topics (in English and Arabic). Set up an AI model of your choice (local Ollama, or a hosted one) and the topics change to fit your own posts, with names that describe them.
- **Your AI profile.** A short summary of who you are now, made on your computer from your topics and eras, to paste into an AI assistant. It never includes your posts.
- **Browse.** Scroll through your posts by topic, year or search. Posts open on X when you want the original.
- **Topics.** Keep or remove whole topics, rename, merge or hide them, and open a topic to see its posts.
- **Review.** Go through the borderline posts one at a time with the arrow keys, and undo any choice.
- **Clean up.** See what stays and what goes, preview your cleaned-up account, and export.
- **Export.** Save the posts you keep (or the posts you remove) as files, and keep a backup before anything is deleted.
- **Delete.** Remove the posts you chose through X's API with your own developer app, or through a browser window that you sign in to yourself (free, but against X's terms: your account can be limited). Both show a preview first, and nothing is deleted until you type a confirmation.
- **English, Arabic and Arabizi.** All three work everywhere, and Arabic posts are shown right to left.

![A topic and its posts, each with Keep and Delete](docs/images/topic.png)

![Clean up: what stays, what goes, and the preview](docs/images/cleanup.png)

## Privacy

- **Your archive stays on your computer.** erase never uploads it and has no telemetry or account.
- **Your passwords stay with you.** API keys and tokens are saved in your system keychain. erase never asks for your X password, and in browser mode you sign in yourself.
- **Your account only.** erase works on your own archive, not on other people's accounts.

The only network calls erase makes:

| What | Why |
| --- | --- |
| Hugging Face | One-time download (about 135 MB) of the small language model used to group your posts by meaning. |
| Your AI provider | Only if you turn on AI topic names. By default this is Ollama on your own computer, so nothing leaves it. If you pick a cloud provider, short excerpts of your posts are sent to that provider, and erase tells you before it does. |
| `api.x.com` | Only if you choose to delete through the X API. |
| `x.com` | Only if you choose to delete through the browser window. |
| Playwright's Chromium download | Only when you press **Download the browser** for the browser method (about 150 MB, once). If Google Chrome is installed, erase uses it with a separate profile and downloads nothing. |

## Guides

- [Getting started](docs/getting-started.md)
- [How to request your X archive](docs/x-archive.md)
- [AI topics: Ollama or a cloud key](docs/ai-topics.md)
- [Cleaning up: export, X API or browser](docs/cleaning-up.md)
- [Create your own X developer app](docs/x-developer-app.md)
- [Privacy](docs/privacy.md)
- [Questions and problems](docs/faq.md)

## Install

1. Open the [Releases page](https://github.com/moyaser315/erase/releases) and download the `.dmg` for your Mac.
2. Open it and drag erase to Applications.

**Mac, until the app is signed:** if macOS says it can't verify the app, open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to erase. You only need to do this once.

## Quick start

1. [Request your X archive](docs/x-archive.md) and wait for X's email (usually 1 to 3 days).
2. Open erase and drag the downloaded `.zip` onto the window.
3. Look at your eras and topics. Nothing is changed or deleted at this point.
4. Choose what to keep and what to remove.
5. Export a backup, then delete. To delete through the X API you first need [your own X developer app](docs/x-developer-app.md). The browser method needs no developer app.

## AI: Ollama or a cloud provider

erase uses an AI model to name your topics and label posts.

- **Ollama (recommended, private).** [Ollama](https://ollama.com) runs models on your own computer. Install it, and erase detects it and can help you download a model. Nothing leaves your machine.
- **LM Studio** also works on your own computer.
- **Cloud provider.** You can use OpenAI, Anthropic, OpenRouter, Groq, DeepSeek or GLM with your own API key. It is usually faster, but short excerpts of your posts go to that company, and it can cost money. If you enter the service's prices, erase shows a cost estimate before it starts.
- **Skip AI.** erase still groups your posts and names them from a built-in list of common topics (English and Arabic). An AI makes them fit your own posts.

## For developers

Requirements: Node 22+, pnpm, and Rust (the desktop shell is generated by Tauri; the app itself is TypeScript). Python 3.13 and [uv](https://docs.astral.sh/uv/) are only needed for the prototype.

The desktop app also needs its helper program, built once with the official Node 25.5 or later from [nodejs.org](https://nodejs.org) (Homebrew's Node can't build it). Run this before the first `pnpm dev:desktop`:

```bash
NODE_OFFICIAL=/path/to/official/node pnpm build:desktop --sidecar-only
```

```bash
pnpm install
pnpm dev:desktop          # run the desktop app
pnpm dev:ui               # run the interface in a browser with sample data
pnpm -r typecheck         # type checks
pnpm test                 # all tests
pnpm test:e2e             # interface tests in a real browser
NODE_OFFICIAL=/path/to/official/node pnpm build:desktop   # build the app
```

See [CONTRIBUTING.md](CONTRIBUTING.md) to get involved and [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

[Apache 2.0](LICENSE).
