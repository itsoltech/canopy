import { Predicate } from "effect";
import { Invalid } from "../store/errors.ts";
import type { JsonObject, JsonValue } from "@canopy/domain";

/** Narrows JSON that is already parsed (tool arguments, jsonb); it decodes nothing. */
export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isJsonArray(value: JsonValue | undefined): value is readonly JsonValue[] {
  return Array.isArray(value);
}

export function requiredString(args: JsonObject, key: string, max = 100_000): string {
  const value = args[key];

  if (!Predicate.isString(value) || !value.trim() || value.length > max)
    throw new Invalid(`${key} is required (at most ${max} characters)`);

  return value.trim();
}
