import { Schema } from "effect";
import { isPluginKey } from "./contract-json.ts";

// oxlint-disable-next-line no-control-regex -- Plugin labels and paths must exclude invisible controls and bidi overrides.
export const unsafeDisplay = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

export const lineBreak = /[\t\n\r\u2028\u2029]/u;

export function displayText(maxLength: number) {
  return Schema.String.check(
    Schema.isMaxLength(maxLength),
    Schema.makeFilter((value) => !unsafeDisplay.test(value) || "Expected plain display text"),
  );
}

export function caption(maxLength: number) {
  return displayText(maxLength).check(
    Schema.makeFilter((value) => (/\S/u.test(value) && !lineBreak.test(value)) || "Expected a single-line label"),
  );
}

export const Identifier = Schema.String.check(
  Schema.isMaxLength(100),
  Schema.isPattern(/^[A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_][A-Za-z0-9_-]*)*$/u),
  Schema.makeFilter((value) => isPluginKey(value) || "Expected an identifier"),
);
