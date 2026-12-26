// Reply schemas (as sent to providers) and the validators for replies. The schemas are written out so
// that `JSON.stringify` of each equals the prototype's `provider_schema(...)` output, key order included
// (golden-tested). Validators follow the prototype's Pydantic models: lenient about types a model often
// gets slightly wrong (`"3"` for 3), strict about names and lengths, and they report where a reply is
// wrong, never the value.

import { codePointLength } from "../util.ts";
import { pyStrip } from "./util.ts";
import {
  CONFIDENCES,
  NO_TOPIC,
  RELEVANCES,
  type Confidence,
  type JsonSchema,
  type Relevance,
} from "./types.ts";

// ---- schemas ----

const STR = { type: "string" } as const;

function closedObject(properties: Record<string, JsonSchema>): JsonSchema {
  return { properties, required: Object.keys(properties), type: "object", additionalProperties: false };
}

/** Schema of {@link GroupNameReply}. */
export const GROUP_NAME_SCHEMA: JsonSchema = closedObject({
  name: {
    description: "Specific 2 to 5 word English name of the shared topic, plain text. Never a language or platform",
    ...STR,
  },
  description: { description: "One short English sentence on what the posts are about, plain text", ...STR },
  coherent: { description: "true when most of the posts share this one topic", type: "boolean" },
});

/** Schema of the taxonomy reply: group ids are an enum and the category count is bounded. */
export function taxonomySchema(groupIds: readonly number[], lo: number, hi: number): JsonSchema {
  return closedObject({
    categories: {
      description: "The categories",
      items: closedObject({
        name: { description: "Plain, short English topic name, 1 to 4 words", ...STR },
        description: { description: "One plain-text line on what belongs here", ...STR },
        group_ids: {
          description: "Ids of the groups that belong in this category",
          items: { enum: [...groupIds], type: "integer" },
          type: "array",
        },
      }),
      maxItems: hi,
      minItems: lo,
      type: "array",
    },
  });
}

/** Schema of one classification batch: ids and category names are enums so constrained decoding keeps to them. */
export function labelBatchSchema(n: number, names: readonly string[], withRelevance: boolean): JsonSchema {
  const item: Record<string, JsonSchema> = {
    id: { enum: Array.from({ length: n }, (_, i) => i + 1), type: "integer" },
    has_topic: { description: "true when the post is about something identifiable", type: "boolean" },
    categories: {
      description: "1 or 2 category names, best first",
      items: { enum: [...names], type: "string" },
      maxItems: 2,
      minItems: 1,
      type: "array",
    },
  };
  if (withRelevance) {
    item["relevance"] = { description: "Fit with the account's focus", enum: [...RELEVANCES], type: "string" };
  }
  item["confidence"] = {
    description: "How sure the categories are right",
    enum: [...CONFIDENCES],
    type: "string",
  };
  return closedObject({
    items: { description: "One item per post, every id once", items: closedObject(item), type: "array" },
  });
}

// ---- validation ----

/** A reply that does not match its schema. `issues` say where and why, never what the value was. */
export class SchemaIssues extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super("the reply does not match the schema");
    this.name = "SchemaIssues";
    this.issues = issues;
  }
}

/** The repair-prompt lines for a failed validation (at most 20, like the prototype). */
export function describeIssues(error: SchemaIssues): string {
  return error.issues
    .slice(0, 20)
    .map((i) => `- ${i}`)
    .join("\n");
}

class Collector {
  readonly issues: string[] = [];

  add(path: string, message: string): void {
    this.issues.push(`${path === "" ? "(top level)" : path}: ${message}`);
  }

  done(): void {
    if (this.issues.length > 0) throw new SchemaIssues(this.issues);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Pydantic-lax integer: an integer number, an integral float, or a string of digits. */
function asInt(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^\s*[+-]?\d+\s*$/.test(v)) return Number(v.trim());
  return undefined;
}

/** Pydantic-lax bool: booleans, 0/1, and the usual yes/no strings. */
function asBool(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (v === 1 || v === 0) return v === 1;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (["true", "t", "yes", "y", "on", "1"].includes(s)) return true;
    if (["false", "f", "no", "n", "off", "0"].includes(s)) return false;
  }
  return undefined;
}

// LabelName: stripped, 1-60 code points, no control or Markdown characters. LabelDescription: stripped, at
// most 200 code points, no control characters.
const LABEL_NAME_RE = /^[^\x00-\x1f\x7f[\]()!<>`*_#|]+$/u;
const LABEL_DESCRIPTION_RE = /^[^\x00-\x1f\x7f]*$/u;

function labelName(c: Collector, path: string, v: unknown): string {
  if (typeof v !== "string") {
    c.add(path, "Input should be a string");
    return "";
  }
  const s = pyStrip(v);
  if (s === "") c.add(path, "String should have at least 1 character");
  else if (codePointLength(s) > 60) c.add(path, "String should have at most 60 characters");
  else if (!LABEL_NAME_RE.test(s)) c.add(path, "String has control or Markdown characters (use plain text)");
  return s;
}

function labelDescription(c: Collector, path: string, v: unknown): string {
  if (typeof v !== "string") {
    c.add(path, "Input should be a string");
    return "";
  }
  const s = pyStrip(v);
  if (codePointLength(s) > 200) c.add(path, "String should have at most 200 characters");
  else if (!LABEL_DESCRIPTION_RE.test(s)) c.add(path, "String has control characters (one plain line)");
  return s;
}

function required(c: Collector, obj: Record<string, unknown>, key: string, path: string): boolean {
  if (key in obj) return true;
  c.add(path === "" ? key : `${path}.${key}`, "Field required");
  return false;
}

export interface GroupNameReply {
  name: string;
  description: string;
  coherent: boolean;
}

/** Validates the naming reply. */
export function validateGroupName(value: unknown): GroupNameReply {
  const c = new Collector();
  if (!isRecord(value)) {
    c.add("", "Input should be a JSON object");
    c.done();
  }
  const obj = value as Record<string, unknown>;
  let name = "";
  let description = "";
  let coherent = false;
  if (required(c, obj, "name", "")) name = labelName(c, "name", obj["name"]);
  if (required(c, obj, "description", "")) description = labelDescription(c, "description", obj["description"]);
  if (required(c, obj, "coherent", "")) {
    const b = asBool(obj["coherent"]);
    if (b === undefined) c.add("coherent", "Input should be a valid boolean");
    else coherent = b;
  }
  c.done();
  return { name, description, coherent };
}

export interface TaxonomyCategoryReply {
  name: string;
  description: string;
  group_ids: number[];
}

export interface TaxonomyReply {
  categories: TaxonomyCategoryReply[];
}

/** A validator for the taxonomy reply with `lo..hi` categories, unique names and no `No topic`. */
export function taxonomyValidator(lo: number, hi: number): (value: unknown) => TaxonomyReply {
  return (value) => {
    const c = new Collector();
    if (!isRecord(value)) {
      c.add("", "Input should be a JSON object");
      c.done();
    }
    const obj = value as Record<string, unknown>;
    const categories: TaxonomyCategoryReply[] = [];
    if (required(c, obj, "categories", "")) {
      const list = obj["categories"];
      if (!Array.isArray(list)) c.add("categories", "Input should be a valid list");
      else if (list.length < lo) c.add("categories", `List should have at least ${lo} items`);
      else if (list.length > hi) c.add("categories", `List should have at most ${hi} items`);
      else {
        list.forEach((raw, i) => {
          const path = `categories.${i}`;
          if (!isRecord(raw)) {
            c.add(path, "Input should be a JSON object");
            return;
          }
          const cat: TaxonomyCategoryReply = { name: "", description: "", group_ids: [] };
          if (required(c, raw, "name", path)) cat.name = labelName(c, `${path}.name`, raw["name"]);
          if (required(c, raw, "description", path)) {
            cat.description = labelDescription(c, `${path}.description`, raw["description"]);
          }
          if (required(c, raw, "group_ids", path)) {
            const ids = raw["group_ids"];
            if (!Array.isArray(ids)) c.add(`${path}.group_ids`, "Input should be a valid list");
            else {
              ids.forEach((id, j) => {
                const n = asInt(id);
                if (n === undefined) c.add(`${path}.group_ids.${j}`, "Input should be a valid integer");
                else cat.group_ids.push(n);
              });
            }
          }
          categories.push(cat);
        });
      }
    }
    c.done();
    const seen = new Set<string>();
    for (const cat of categories) {
      const key = cat.name.toLowerCase();
      if (key === NO_TOPIC.toLowerCase()) c.add("categories", `'${NO_TOPIC}' is added by the app; do not return it`);
      else if (seen.has(key)) c.add("categories", `category name '${cat.name}' is used twice`);
      seen.add(key);
    }
    c.done();
    return { categories };
  };
}

export interface PostLabelReply {
  id: number;
  has_topic: boolean;
  categories: string[];
  relevance: Relevance | null;
  confidence: Confidence;
}

export interface LabelBatchReply {
  items: PostLabelReply[];
}

/**
 * A validator for one batch reply. Types are lenient (a name that is not in the taxonomy or an id outside the
 * batch is the service's business, not a schema error); `relevance` is required only when a focus was set.
 */
export function labelBatchValidator(withRelevance: boolean): (value: unknown) => LabelBatchReply {
  return (value) => {
    const c = new Collector();
    if (!isRecord(value)) {
      c.add("", "Input should be a JSON object");
      c.done();
    }
    const obj = value as Record<string, unknown>;
    const items: PostLabelReply[] = [];
    if (required(c, obj, "items", "")) {
      const list = obj["items"];
      if (!Array.isArray(list)) c.add("items", "Input should be a valid list");
      else {
        list.forEach((raw, i) => {
          const path = `items.${i}`;
          if (!isRecord(raw)) {
            c.add(path, "Input should be a JSON object");
            return;
          }
          const item: PostLabelReply = { id: 0, has_topic: false, categories: [], relevance: null, confidence: "low" };
          if (required(c, raw, "id", path)) {
            const id = asInt(raw["id"]);
            if (id === undefined) c.add(`${path}.id`, "Input should be a valid integer");
            else item.id = id;
          }
          if (required(c, raw, "has_topic", path)) {
            const b = asBool(raw["has_topic"]);
            if (b === undefined) c.add(`${path}.has_topic`, "Input should be a valid boolean");
            else item.has_topic = b;
          }
          if (required(c, raw, "categories", path)) {
            const names = raw["categories"];
            if (!Array.isArray(names)) c.add(`${path}.categories`, "Input should be a valid list");
            else {
              names.forEach((n, j) => {
                if (typeof n === "string") item.categories.push(n);
                else c.add(`${path}.categories.${j}`, "Input should be a valid string");
              });
            }
          }
          if (withRelevance && required(c, raw, "relevance", path)) {
            const r = raw["relevance"];
            if (RELEVANCES.includes(r as Relevance)) item.relevance = r as Relevance;
            else c.add(`${path}.relevance`, "Input should be 'keep', 'borderline' or 'off_topic'");
          }
          if (required(c, raw, "confidence", path)) {
            const k = raw["confidence"];
            if (CONFIDENCES.includes(k as Confidence)) item.confidence = k as Confidence;
            else c.add(`${path}.confidence`, "Input should be 'high', 'medium' or 'low'");
          }
          items.push(item);
        });
      }
    }
    c.done();
    return { items };
  };
}
