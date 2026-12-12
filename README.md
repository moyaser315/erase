# erase

> **Find your eras. Erase the rest.**

`erase` reads your X (Twitter) archive, discovers what you actually post about, shows you your posting *eras*, and helps you remove the posts that no longer fit who you are now. Everything runs on your machine. Your archive is never uploaded anywhere.

> **Status:** early development. Nothing is released yet.

## Why

People change: uni shitposts, phases, old hot takes. Existing deletion tools filter by keyword or date, so they can't tell a tech post from a meme that mentions "code". `erase` discovers your real topics from your own posts, with no preset categories. You decide which topics to keep, and it exports or deletes exactly the posts you chose.

## Principles

- **Local only.** Your archive and API tokens never leave your machine, and there's no telemetry. The only network calls are a one-time model download and, if you choose native deletion, calls to X's API.
- **Your account only.** `erase` works on your own archive. It never analyzes other people's accounts.
- **Multilingual from day one.** English, Arabic and Arabizi are first-class.
- **Honest insights.** Descriptive stats about what and how you post, with no personality diagnoses.
- **Nothing irreversible by surprise.** Dry runs, automatic backups and typed confirmations.

## Features

### Discover
- **Topic discovery without presets:** embeddings and clustering find the categories in your posts.
- **Ranked, auto-labeled categories:** sorted by size and named from their most distinctive words. A small LLM can optionally give them human names.
- **Multi-label:** every post gets a ranked list of categories. Reject a category and its posts fall back to their next-best one.
- **Granularity slider:** from 5 broad categories to 40 fine ones.

### Clean
- **Review:** merge, rename and reject categories, and mark whole categories as keep or delete.
- **Swipe mode ("Would you post this today?"):** keep or delete borderline posts one at a time.
- **Brand alignment score:** describe the account you want ("tech + faith") and every post is scored against it.
- **Recruiter view:** the first 50 posts someone sees on your profile after the cleanup.

### Delete
Three routes, cheapest first:
1. **Manual:** a list of links to open and delete yourself.
2. **Third-party tool:** export a filtered archive containing only the posts to delete, for tools that delete everything in an uploaded archive. Compatibility is still to be verified.
3. **Native:** delete through X's API with your own developer app, from the desktop app. It deletes exact IDs at any age, shows the cost and time up front, and runs a resumable queue that respects rate limits.

### Eras (insights)
- **Eras timeline:** your topics over time, such as "Uni shitposter (2021–23) → Builder (2024–)".
- **Sentiment over time.**
- **Tone profile:** humor, complaints, opinions, sharing and questions.
- **Vocabulary drift:** words you stopped using and words you started using.
- **Language mix over time:** Arabic, English and Arabizi.
- **Likes vs posts:** what you like compared with what you post.
- **What worked:** engagement by era and category.
- **Posting rhythm:** hours, days and streaks.
- **Shareable card:** built only from aggregates, so no post text leaks.

### Second life
- **Blog export:** kept threads exported as Markdown for a blog or portfolio.
- **Profile suggestions:** a pinned post and bio drawn from your strongest category.

## License

[Apache 2.0](LICENSE).
