# Contributing

Thanks for helping. Small, focused pull requests are easiest to review.

## Setup

Needs Node 22+, pnpm, and Rust (for the Tauri shell). Python 3.13 and uv are only needed for the prototype.

The desktop app's helper program is built with the official Node 25.5 or later from nodejs.org (Homebrew's Node can't build it). Build it once before the first `pnpm dev:desktop`.

```bash
pnpm install
NODE_OFFICIAL=/path/to/official/node pnpm build:desktop --sidecar-only   # once
pnpm dev:desktop       # desktop app
pnpm dev:ui            # interface in a browser with sample data
```

## Before you open a pull request

```bash
pnpm -r typecheck
pnpm test && pnpm test:parity
pnpm test:e2e            # interface tests in a real browser (not in CI)
cd prototype && uv sync && uv run ruff check . && uv run black --check . && uv run mypy && uv run pytest   # if you touched prototype/
```

CI runs the same checks, except the browser tests.

## Ground rules

- **Never use a real X archive** in tests, issues or screenshots. Use the synthetic data in `fixtures/synthetic/`.
- **Privacy first.** No telemetry, and no new network calls without discussing them in an issue first. Secrets go in the OS keychain only.
- **Deleting is dry run by default** and always needs an explicit confirmation.
- **Arabic and Arabizi are core.** Text features need tests with English, Arabic, Arabizi and mixed text.
- **Plain language** in the interface: the app is for non-developers.
- Don't add Rust code: app logic is TypeScript.

By contributing you agree your work is released under the Apache 2.0 license.
