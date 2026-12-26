# Privacy

erase is private by default. It has no account, no telemetry and no tracking.

## What stays on your computer

- Your archive and everything erase learns from it: topics, labels, your story, exports and backups.
- Your choices (what to keep and what to remove).

erase never uploads your archive.

## Passwords and keys

- erase never asks for your X password. In browser mode you sign in yourself, in a separate window.
- AI keys and X tokens are saved in your system keychain. Never in files or logs.

## The only places erase talks to

| Host | When | Why |
| --- | --- | --- |
| `huggingface.co` and its download servers (CDN) | Once, when you first open an archive | Downloads a small language model (about 135 MB) that groups your posts by meaning. After that it works offline. |
| Your AI provider | Only if you turn on AI topics | By default Ollama on your own computer, so nothing leaves it. If you choose a cloud service, short excerpts of your posts go to the host you chose, and erase tells you first. |
| `api.x.com` | Only if you delete through the X API | Signs you in and deletes the posts you chose. |
| `x.com` pages | Only for the browser method, or when you open a post | Opened in your own browser, or in the sign-in window of the browser method. |
| Playwright's Chromium download | Only when you press **Download the browser** for the browser method | Gets the browser window that the browser method uses (about 150 MB, once). If Google Chrome is installed, erase uses it with a separate profile and downloads nothing. |

Nothing else. Help links (X's help and developer pages, Ollama, LM Studio, this project's GitHub page) open in your own browser, only when you click them. erase has no updater and does not check for updates.

## Share cards

The share card contains counts, years and topic names only. It never contains your posts, other people's handles or links. Your own @handle is shown only if you switch it on. Look at the preview before you save.

## Remove everything

Delete your account's folder in erase's data folder, and remove saved keys with **Remove key** in Settings (or in your keychain app).

Found a security problem? See `SECURITY.md` in the repository.
