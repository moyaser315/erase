# Synthetic X archives

`generate.py` writes fake X (Twitter) archives for tests and demos, so nobody needs a real archive.

```
python3 tools/synthetic/generate.py          # writes fixtures/synthetic/{small,full}/
python3 -m unittest tools/synthetic/test_generate.py
```

Python 3.12+, standard library only. The seed is fixed, so every run writes the same bytes. If you change the generator or `templates.py`, regenerate and commit the fixtures together; the tests fail when the files on disk are stale.

## What it writes

| Archive | Posts | Likes | Deleted |
|---|---|---|---|
| `fixtures/synthetic/small/` | 200 | 1,000 | 14 |
| `fixtures/synthetic/full/` | 2,000 | 10,000 | 140 |

Each has `data/tweets.js`, `data/like.js`, `data/account.js` and `data/deleted-tweets.js`, with the same `window.YTD.<name>.part0 = [...]` prefixes, wrapper objects and field shapes as a real export. Like a real export, counts, ids and entity indices are strings, and HTML special characters in `full_text` are escaped (`&amp;`, `&lt;`, `&gt;`).

The content is made up but has structure to find:

- Posts from 2018 to 2026, with topics that change over time: university life early on, tech later, memes and daily life throughout, religion steady with a rise in Ramadan, and sports surges during tournaments.
- Arabic (Egyptian and MSA), English, Arabizi (`ana 3ayez a5las el project da`) and mixed Arabic/English posts.
- Reposts, replies, self-reply threads, hashtags, mentions, links, media, and engagement that is mostly small with a few viral posts.
- Likes with a different topic mix from the posts.

Every account, name and link is fake. Links use `example.*` domains and the account email is `user@example.com`.

## Files

- `generate.py`: the generator. `--out DIR` writes somewhere else; `--sizes small` writes one size.
- `templates.py`: post templates and slot values per topic and language.
- `test_generate.py`: checks determinism, format, field types, internal consistency and rough proportions.
