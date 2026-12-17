// buildContext: reviewed data from one or more accounts in, a PersonalContext out.
// Everything here is a pure function of the inputs and options (no clock, no randomness).
import { classifySensitive } from "./sensitive.ts";
import { cleanName, cleanUserText, compareText, fold, hash, round4 } from "./text.ts";
import type {
  BuildOptions,
  ContextInput,
  EraItem,
  FocusItem,
  InterestItem,
  MovedPastItem,
  PersonalContext,
  Provenance,
  SensitiveCategory,
  SensitiveItem,
  SourceSummary,
  TopicItem,
  Trend,
} from "./types.ts";
import { CONTEXT_FORMAT, CONTEXT_VERSION } from "./types.ts";
import { voiceItems } from "./voice.ts";

const OFF_TOPIC_SHARE = 0.6;
const OFF_TOPIC_MIN_POSTS = 5;
const TREND_MIN_POSTS = 5;
const TREND_DELTA = 0.05;
const CO_TOPIC_SHARE = 0.15;
const MAX_INTERESTS = 15;

interface TopicAgg {
  key: string;
  name: string;
  posts: number;
  first: string;
  last: string;
  early: number;
  late: number;
  sources: Set<string>;
  accounts: Set<string>;
}

function quarterOf(iso: string): string {
  return `${iso.slice(0, 4)}Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
}

function own<T>(rec: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return rec !== undefined && Object.hasOwn(rec, key) ? rec[key] : undefined;
}

function yearOf(quarter: string): string {
  return quarter.slice(0, 4);
}

function span(start: string, end: string): string {
  const a = yearOf(start);
  const b = yearOf(end);
  return a === b ? a : `${a}\u2013${b}`;
}

function provenance(data: Provenance["data"], inputs: readonly ContextInput[], from: string | null, to: string | null): Provenance {
  return {
    sources: [...new Set(inputs.map((i) => i.sourceId))].sort(compareText),
    accounts: [...new Set(inputs.flatMap((i) => (i.accountKey ? [i.accountKey] : [])))].sort(compareText),
    data,
    from,
    to,
  };
}

/** Topic names the context may use: cleaned, with their sensitive category and whether the user moved past them. */
interface Resolved {
  key: string;
  name: string;
  sensitive: SensitiveCategory | null;
}

export function buildContext(inputs: readonly ContextInput[], options: BuildOptions = {}): PersonalContext {
  const forcedSensitive: Record<string, SensitiveCategory> = Object.create(null) as Record<string, SensitiveCategory>;
  for (const [name, cat] of Object.entries(options.sensitiveNames ?? {})) forcedSensitive[fold(cleanName(name))] = cat;
  const enabledSensitive = new Set((options.sensitiveEnabled ?? []).map(fold));
  const disabledIds = new Set(options.disabledIds ?? []);
  const minPosts = options.minTopicPosts ?? 3;
  const maxTopics = options.maxTopics ?? 30;
  const sorted = [...inputs].sort((a, b) => compareText(a.sourceId, b.sourceId) || compareText(a.accountKey ?? "", b.accountKey ?? ""));

  const sensitiveByKey = new Map<string, SensitiveCategory | null>();
  const resolve = (raw: string): Resolved | null => {
    const name = cleanName(raw);
    if (name === "") return null;
    const key = fold(name);
    const sensitive = own(forcedSensitive, key) ?? classifySensitive(name);
    sensitiveByKey.set(key, sensitive);
    return { key, name, sensitive };
  };

  // Global time range for trends.
  let tMin = Infinity;
  let tMax = -Infinity;
  for (const input of sorted) {
    for (const p of input.posts) {
      const t = Date.parse(p.created_at);
      if (Number.isNaN(t)) continue;
      if (t < tMin) tMin = t;
      if (t > tMax) tMax = t;
    }
  }
  const third = (tMax - tMin) / 3;

  const topics = new Map<string, TopicAgg>();
  const resolvedCache = new Map<string, Resolved | null>();
  const resolveCached = (raw: string): Resolved | null => {
    if (!resolvedCache.has(raw)) resolvedCache.set(raw, resolve(raw));
    return resolvedCache.get(raw)!;
  };
  const moved = new Map<string, MovedPastItem["reason"]>();
  let totalTopicPosts = 0;
  let earlyTotal = 0;
  let lateTotal = 0;

  for (const input of sorted) {
    const builtin = new Set(input.lens.builtin);
    const perRaw = new Map<string, { n: number; off: number }>();
    for (const p of input.posts) {
      const cid = own(input.lens.primary, p.id);
      if (cid === undefined || cid < 0 || builtin.has(cid)) continue;
      const raw = own(input.lens.names, String(cid));
      if (raw === undefined) continue;
      const r = resolveCached(raw);
      if (!r) continue;
      let a = topics.get(r.key);
      if (!a) topics.set(r.key, (a = { key: r.key, name: r.name, posts: 0, first: "9999", last: "", early: 0, late: 0, sources: new Set(), accounts: new Set() }));
      const day = p.created_at.slice(0, 7);
      a.posts++;
      if (day < a.first) a.first = day;
      if (day > a.last) a.last = day;
      a.sources.add(input.sourceId);
      if (input.accountKey) a.accounts.add(input.accountKey);
      totalTopicPosts++;
      const t = Date.parse(p.created_at);
      if (!Number.isNaN(t) && third > 0) {
        if (t < tMin + third) (a.early++, earlyTotal++);
        else if (t > tMax - third) (a.late++, lateTotal++);
      }
      const c = perRaw.get(raw) ?? { n: 0, off: 0 };
      c.n++;
      if (own(input.labels, p.id)?.relevance === "off_topic") c.off++;
      perRaw.set(raw, c);
    }
    for (const [raw, c] of perRaw) {
      const r = resolveCached(raw);
      if (!r) continue;
      if (c.n >= OFF_TOPIC_MIN_POSTS && c.off / c.n >= OFF_TOPIC_SHARE && !moved.has(r.key)) moved.set(r.key, "off_topic");
    }
    for (const [raw, mark] of Object.entries(input.project?.llm_category_marks ?? {})) {
      if (mark !== "delete") continue;
      const r = resolveCached(raw);
      if (r) moved.set(r.key, "marked_delete");
    }
  }

  const sensitiveOf = (key: string): SensitiveCategory | null => sensitiveByKey.get(key) ?? null;

  const all = [...topics.values()].filter((t) => t.posts >= minPosts).sort((a, b) => b.posts - a.posts || compareText(a.key, b.key));

  const topicProv = (a: TopicAgg): Provenance => ({
    sources: [...a.sources].sort(compareText),
    accounts: [...a.accounts].sort(compareText),
    data: "posts",
    from: `${a.first}-01`,
    to: `${a.last}-28`,
  });
  const trendOf = (a: TopicAgg): Trend => {
    if (a.posts < TREND_MIN_POSTS || earlyTotal === 0 || lateTotal === 0) return "steady";
    const d = a.late / lateTotal - a.early / earlyTotal;
    return d > TREND_DELTA ? "rising" : d < -TREND_DELTA ? "fading" : "steady";
  };
  const enabledFor = (id: string): boolean => !disabledIds.has(id);

  const topicItems: TopicItem[] = [];
  const sensitiveItems: SensitiveItem[] = [];
  const movedItems: MovedPastItem[] = [];
  for (const a of all) {
    const cat = sensitiveOf(a.key);
    const weight = round4(a.posts / (totalTopicPosts || 1));
    if (cat) {
      const id = `sensitive:${hash(a.key)}`;
      sensitiveItems.push({
        id,
        enabled: enabledSensitive.has(a.key) && enabledFor(id),
        provenance: topicProv(a),
        sensitive: cat,
        topic: a.name,
        category: cat,
        weight,
        posts: a.posts,
        firstSeen: a.first,
        lastSeen: a.last,
      });
      continue;
    }
    const reason = moved.get(a.key);
    if (reason) {
      const id = `moved:${hash(a.key)}`;
      movedItems.push({ id, enabled: enabledFor(id), provenance: topicProv(a), sensitive: null, topic: a.name, reason });
      continue;
    }
    const id = `topic:${hash(a.key)}`;
    topicItems.push({
      id,
      enabled: enabledFor(id),
      provenance: topicProv(a),
      sensitive: null,
      name: a.name,
      weight,
      posts: a.posts,
      firstSeen: a.first,
      lastSeen: a.last,
      trend: trendOf(a),
    });
  }
  const shownTopics = topicItems.slice(0, maxTopics);
  const isPlain = (key: string): boolean => sensitiveOf(key) === null && !moved.has(key);

  // Eras
  const eraItems: EraItem[] = [];
  for (const input of sorted) {
    const builtin = new Set(input.lens.builtin);
    for (const era of input.eras ?? []) {
      if (era.category < 0 || builtin.has(era.category)) continue;
      const raw = own(input.lens.names, String(era.category));
      const r = raw === undefined ? null : resolveCached(raw);
      if (!r || !isPlain(r.key)) continue;
      const counts = new Map<string, { name: string; n: number }>();
      let total = 0;
      for (const p of input.posts) {
        const q = quarterOf(p.created_at);
        if (q < era.start || q > era.end) continue;
        const cid = own(input.lens.primary, p.id);
        if (cid === undefined || cid < 0 || builtin.has(cid)) continue;
        const craw = own(input.lens.names, String(cid));
        const cr = craw === undefined ? null : resolveCached(craw);
        if (!cr || !isPlain(cr.key)) continue;
        total++;
        const c = counts.get(cr.key) ?? { name: cr.name, n: 0 };
        c.n++;
        counts.set(cr.key, c);
      }
      const co = [...counts.entries()]
        .filter(([k, c]) => k !== r.key && total > 0 && c.n / total >= CO_TOPIC_SHARE)
        .sort((a, b) => b[1].n - a[1].n || compareText(a[0], b[0]))
        .slice(0, 2)
        .map(([, c]) => c.name);
      const names = [r.name, ...co];
      const id = `era:${hash(`${input.sourceId}|${input.accountKey ?? ""}|${era.start}|${era.end}|${r.key}`)}`;
      eraItems.push({
        id,
        enabled: enabledFor(id),
        provenance: provenance("eras", [input], `${yearOf(era.start)}-01-01`, `${yearOf(era.end)}-12-31`),
        sensitive: null,
        start: era.start,
        end: era.end,
        topics: names,
        summary: `${span(era.start, era.end)}: ${names.join(", ")}`,
      });
    }
  }
  eraItems.sort((a, b) => compareText(a.start, b.start) || compareText(a.end, b.end) || compareText(a.id, b.id));

  // Focus
  const focus: FocusItem[] = [];
  const seenFocus = new Set<string>();
  for (const input of sorted) {
    const text = cleanUserText(input.project?.llm_focus ?? "", 300);
    const key = fold(text);
    if (text === "" || seenFocus.has(key)) continue;
    seenFocus.add(key);
    const id = `focus:declared:${hash(key)}`;
    const cat = classifySensitive(text);
    focus.push({ id, kind: "declared", text, enabled: cat === null && enabledFor(id), provenance: provenance("project", [input], null, null), sensitive: cat });
  }
  const latest = [...eraItems].sort((a, b) => compareText(b.end, a.end) || compareText(b.start, a.start) || compareText(a.id, b.id))[0];
  if (latest) {
    const id = "focus:latest_era";
    focus.push({
      id,
      kind: "latest_era",
      text: `Lately: ${latest.topics[0]}, since ${yearOf(latest.start)}.`,
      enabled: enabledFor(id),
      provenance: { ...latest.provenance },
      sensitive: null,
    });
  }

  // Interests
  const likeTotals = new Map<string, { name: string; n: number; inputs: ContextInput[] }>();
  let taggedLikes = 0;
  for (const input of sorted) {
    for (const [raw, n] of Object.entries(input.likes?.byTopic ?? {})) {
      const r = resolveCached(raw);
      if (!r || !Number.isFinite(n) || n <= 0) continue;
      taggedLikes += n;
      const c = likeTotals.get(r.key) ?? { name: r.name, n: 0, inputs: [] };
      c.n += n;
      c.inputs.push(input);
      likeTotals.set(r.key, c);
    }
  }
  const interests: InterestItem[] = [...likeTotals.entries()]
    .filter(([k]) => isPlain(k))
    .sort((a, b) => b[1].n - a[1].n || compareText(a[0], b[0]))
    .slice(0, MAX_INTERESTS)
    .map(([k, c]) => {
      const id = `interest:${hash(k)}`;
      return { id, enabled: enabledFor(id), provenance: provenance("likes", c.inputs, null, null), sensitive: null, topic: c.name, likes: c.n, share: round4(c.n / (taggedLikes || 1)) };
    });

  const voice = voiceItems(sorted, options.utcOffsetHours ?? 0, provenance("posts", sorted, null, null)).map((v) => ({ ...v, enabled: enabledFor(v.id) }));

  const about = cleanUserText(options.about ?? "");
  const sources: SourceSummary[] = sorted.map((i) => {
    const d = i.posts.map((p) => p.created_at.slice(0, 10)).sort();
    return { sourceId: i.sourceId, accountKey: i.accountKey ?? null, posts: i.posts.length, from: d[0] ?? null, to: d[d.length - 1] ?? null };
  });

  return {
    format: CONTEXT_FORMAT,
    version: CONTEXT_VERSION,
    generatedAt: options.generatedAt ?? null,
    sources,
    about: about === "" ? null : { id: "about", text: about, enabled: enabledFor("about"), provenance: provenance("user", [], null, null), sensitive: null },
    focus,
    topics: shownTopics,
    eras: eraItems,
    voice,
    interests,
    movedPast: movedItems.sort((a, b) => compareText(a.topic, b.topic)),
    sensitive: sensitiveItems,
  };
}
