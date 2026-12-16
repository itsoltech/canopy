import { createHash } from "node:crypto";
import { Predicate } from "effect";

// PostgreSQL jsonb prints numeric tokens at their original decimal scale, including trailing zeros.
// Keep the original token when JS decodes it; a binary64 round-trip would corrupt hashes and settings.
class Decimal {
  constructor(readonly source: string) {}

  text() {
    const [mantissa = "", exponent = "0"] = this.source.toLowerCase().split("e");
    const [integer = "", fraction = ""] = mantissa.replace("-", "").split(".");
    const digits = integer + fraction;
    const point = integer.length + Number(exponent);

    if (point > 131072 || fraction.length - Number(exponent) > 16383)
      throw new Error("JSON number exceeds numeric range");

    const left = point <= 0 ? "0" : digits.padEnd(point, "0").slice(0, point);
    const right = point < 0 ? "0".repeat(-point) + digits : digits.slice(point);
    const sign = mantissa.startsWith("-") && /[1-9]/.test(digits) ? "-" : "";

    return sign + left.replace(/^0+(?=[0-9])/, "") + (right ? "." + right : "");
  }
}

export interface JsonObject {
  [key: string]: JsonValue;
}

export type JsonValue = null | boolean | string | Decimal | JsonValue[] | JsonObject;

export function parse(text: string): JsonValue {
  return JSON.parse(text, (_key, value: JsonValue | number, context?: { source: string }) =>
    Predicate.isNumber(value) && context ? new Decimal(context.source) : value,
  );
}

export function object(value: JsonValue): value is JsonObject {
  return value !== null && Predicate.isObject(value) && !Array.isArray(value) && !(value instanceof Decimal);
}

function keyOrder(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);

  return x.length - y.length || x.compare(y);
}

/** Match jsonb::text used in persisted projection digests. Null stripping only applies to object fields. */
export function pgJson(value: JsonValue, stripNulls = false, compare = false): string {
  if (value instanceof Decimal) {
    const decimal = value.text();

    return compare && decimal.includes(".") ? decimal.replace(/0+$/, "").replace(/\.$/, "") : decimal;
  }

  if (Array.isArray(value)) return "[" + value.map((item) => pgJson(item, stripNulls, compare)).join(", ") + "]";

  if (!object(value)) return JSON.stringify(value);

  const fields = Object.keys(value)
    .filter((k) => !(stripNulls && value[k] === null))
    .sort(keyOrder);

  return "{" + fields.map((k) => JSON.stringify(k) + ": " + pgJson(value[k]!, stripNulls, compare)).join(", ") + "}";
}

export function jsonEqual(a: string, b: string) {
  return a === b || pgJson(parse(a), false, true) === pgJson(parse(b), false, true);
}

/** PostgreSQL's ? operator also tests top-level string elements in arrays and scalar strings. */
export function jsonHas(text: string | null, key: string) {
  if (text === null) return null;
  const value = parse(text);

  if (object(value)) return Object.hasOwn(value, key);

  return Array.isArray(value) ? value.includes(key) : value === key;
}

export function pgJsonbText(text: string) {
  return pgJson(parse(text));
}

function preview(value: JsonValue, depth: number): JsonValue {
  if (depth > 12) return null;

  if (Predicate.isString(value)) {
    // At most two UTF-16 code units per PostgreSQL character.
    return Array.from(value.slice(0, 4096)).slice(0, 2048).join("");
  }

  if (Array.isArray(value)) return value.slice(0, 16).map((child) => preview(child, depth + 1));

  if (!object(value)) return value;
  const keys = Object.keys(value).sort(keyOrder).slice(0, 64);

  return Object.fromEntries(keys.map((key) => [key, preview(value[key]!, depth + 1)]));
}

export function replicationJsonPreview(text: string | null) {
  return text === null ? null : pgJson(preview(parse(text), 0));
}

export function threadListSettings(text: string) {
  const input = parse(text);
  const fields: JsonObject = {};

  if (object(input)) {
    for (const key of ["model", "effort", "serviceTier", "permissionMode", "permissionModeNote"]) {
      fields[key] = input[key] ?? null;
    }
  }

  return pgJson(fields, true);
}

export function workerProfileNames(text: string) {
  const input = parse(text);
  const profiles = object(input) ? input["profiles"] : null;
  const names: [string, string][] = [];

  if (Array.isArray(profiles)) {
    for (const profile of profiles) {
      if (!object(profile)) continue;
      const id = profile["id"];
      const name = profile["displayName"];

      if (Predicate.isString(id) && (name === undefined || Predicate.isString(name))) names.push([id, name ?? ""]);
    }
  }

  return pgJson(Object.fromEntries(names));
}

export function prSummaryHash(account: string | null, revision: bigint | null, summary: string | null) {
  const value = summary === null ? null : parse(summary);

  if (object(value)) delete value["verifiedAt"];
  const clean = Array.isArray(value) ? value.filter((item) => item !== "verifiedAt") : value;
  const payload = pgJson([account, revision === null ? null : new Decimal(String(revision)), clean]);

  return createHash("sha256").update(payload).digest();
}

export const canonicalUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function validStringArray(text: string) {
  const value = parse(text);

  return Array.isArray(value) && value.every(Predicate.isString);
}

/** Enforce the element type and rectangular dimensions of PG arrays. */
export function validArray(text: string, type: string) {
  const value = parse(text);

  if (!Array.isArray(value)) return false;
  const dimensions: number[] = [];
  let depth: number | undefined;

  function valid(items: JsonValue[], level: number): boolean {
    if (level >= 6 || (dimensions[level] !== undefined && dimensions[level] !== items.length)) return false;
    dimensions[level] = items.length;

    return items.every((item) => {
      if (Array.isArray(item)) return valid(item, level + 1);
      depth ??= level;

      return (
        depth === level &&
        (item === null || (Predicate.isString(item) && (type === "text" || canonicalUuid.test(item))))
      );
    });
  }

  return valid(value, 0) && (depth === undefined || dimensions.length === depth + 1);
}

/** Recursively rebase credential references without converting unrelated JSON numbers to doubles. */
export function remapSecretRefs(text: string, mapping: string) {
  const values = parse(mapping);

  if (!object(values)) throw new Error("Invalid consolidation secret mapping");
  const map = values;

  function replace(value: JsonValue): JsonValue {
    if (Array.isArray(value)) return value.map(replace);

    if (!object(value)) return value;

    return Object.fromEntries(
      Object.entries(value).map(([field, child]) => [
        field,
        field === "secretRef" && Predicate.isString(child) && Object.hasOwn(map, child) ? map[child]! : replace(child),
      ]),
    );
  }

  return pgJson(replace(parse(text)));
}
