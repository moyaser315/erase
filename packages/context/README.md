# @erase/context

Turns reviewed erase data into a portable "this is me" context, locally. No network, no server. The result holds summaries and statistics, never raw posts.

```ts
import { buildContext, renderMarkdown, renderJson, setItemEnabled } from "@erase/context";

const ctx = buildContext(
  [
    { sourceId: "x", accountKey: "x-123", posts, lens, eras, likes, project, labels },
    // more accounts or sources: same shape
  ],
  { about: "Written by the user.", utcOffsetHours: 2, generatedAt: null },
);

const reviewed = setItemEnabled(ctx, ctx.topics[0].id, false); // the user switches lines off
const markdown = renderMarkdown(reviewed, { tokenBudget: 800 }); // paste into custom instructions
const json = renderJson(reviewed); // versioned twin, validates against schema/personal-context.schema.json
```

## Inputs

Each input is one account's analysis, already normalized by `@erase/core`: `posts` (normalized posts), `lens` (category per post, names, built-in ids), optional `eras`, `likes` (counts per topic name), `project` (`llm_focus`, `llm_category_marks`) and `labels` (relevance per post). The types are structural, so core's own values fit as they are.

## Sections

About (only text the user wrote), current focus, topics (weight, first and last seen, trend), eras, voice (languages, mix, length, emoji, rhythm: statistics only), interests (from likes), moved past (topics marked delete or mostly off-topic) and sensitive.

Every item has an `id`, an `enabled` flag and `provenance` (sources, accounts, kind of data, date range). Only enabled items are rendered. `listItems`, `setItemEnabled` and `setSectionEnabled` support a review screen; `serializeContext` saves the full review model (keeps disabled items, local only).

## Guarantees

- Post text is read only to measure it. No post text, mention, handle or link is written to any output.
- Topic names are cleaned of handles and links; other people's data is never read.
- Religion, politics, health and sexuality topics are held back by default, in every section. They appear only in the `sensitive` section and only when named in `sensitiveEnabled` (or switched on in review). `classifySensitive` is a conservative keyword check with Arabic and Arabizi terms; `sensitiveNames` forces a category for a custom topic.
- Output is deterministic for the same inputs and does not depend on input order.

## Output

Markdown wraps Arabic topic names in bidi isolates (`bidi: false` turns that off) and drops the lowest-priority lines first when `tokenBudget` is set. The JSON export carries `format: "erase.personal-context"` and `version: 1`.
