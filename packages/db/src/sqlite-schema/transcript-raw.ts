import { Schema, Predicate } from "effect";
import { object, parse, pgJson, type JsonValue } from "./json.ts";

const references = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        raw: Schema.Array(Schema.String),
        payload: Schema.Array(Schema.String),
        json: Schema.optionalKey(Schema.Literal(true)),
      }),
    ),
  ),
);

type Reference = ReturnType<typeof references>[number];

function at(value: JsonValue, path: readonly string[]): JsonValue | undefined {
  let node: JsonValue | undefined = value;

  for (const key of path) {
    if (node === undefined || (!Array.isArray(node) && !object(node)) || !Object.hasOwn(node, key)) return;

    if (Array.isArray(node)) node = node[Number(key)];
    else if (object(node)) node = node[key];
    else return;
  }

  return node;
}

function replace(root: JsonValue, path: readonly string[], value: JsonValue) {
  const key = path.at(-1);

  if (key === undefined) return value;
  const parent = at(root, path.slice(0, -1));

  if (Array.isArray(parent)) parent[Number(key)] = value;
  else if (parent !== undefined && object(parent)) parent[key] = value;
  else throw new Error("Invalid transcript raw path");

  return root;
}

function replacement(payload: JsonValue, ref: Reference) {
  const text = at(payload, ref.payload);

  if (!Predicate.isString(text)) return;

  if (!ref.json) return text;

  try {
    const value = parse(text);

    if (object(value) || Array.isArray(value)) return value;
  } catch {
    // Older provider items may contain a plain string instead of serialized JSON.
  }

  return undefined;
}

/** Compare original decimal tokens and scale before substituting a duplicate structured value. */
export function applyRawRefs(raw: string | null, payload: string, candidates: string | null) {
  if (raw === null || candidates === null) return null;
  let compact = parse(raw);
  const event = parse(payload);
  const accepted: Reference[] = [];

  for (const ref of references(candidates)) {
    const original = at(compact, ref.raw);
    const mapped = replacement(event, ref);

    if (original === undefined || mapped === undefined || pgJson(original) !== pgJson(mapped)) continue;
    compact = replace(compact, ref.raw, null);
    accepted.push(ref);
  }

  if (!accepted.length) return null;
  const result = { raw: pgJson(compact), refs: JSON.stringify(accepted) };

  return Buffer.byteLength(result.raw) + Buffer.byteLength(result.refs) < Buffer.byteLength(raw)
    ? JSON.stringify(result)
    : null;
}

export function restoreEventRaw(raw: string | null, payload: string, refs: string | null) {
  if (raw === null || refs === null) return raw;
  let restored = parse(raw);
  const event = parse(payload);

  for (const ref of references(refs)) {
    const mapped = replacement(event, ref);

    if (mapped === undefined || at(restored, ref.raw) !== null)
      throw new Error("Invalid transcript raw payload reference");
    restored = replace(restored, ref.raw, mapped);
  }

  return pgJson(restored);
}
