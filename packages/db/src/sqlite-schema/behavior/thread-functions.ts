import type { Database } from "bun:sqlite";
import { jsonEqual } from "../json.ts";

const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Increment or decrement the integer prefix of a fractional order key. */
function step(prefix: string, forward: boolean): string | null {
  const fill = forward ? "0" : "z";

  for (let i = prefix.length - 1; i > 0; i--) {
    const digit = alphabet.indexOf(prefix.charAt(i)) + (forward ? 1 : -1);

    if (digit >= 0 && digit < alphabet.length)
      return prefix.slice(0, i) + alphabet.charAt(digit) + fill.repeat(prefix.length - i - 1);
  }

  const head = prefix.charAt(0);

  if (forward && head === "Z") return "a0";

  if (!forward && head === "a") return "Zz";

  if ((forward && head === "z") || (!forward && head === "A")) return null;
  const code = head.charCodeAt(0) + (forward ? 1 : -1);

  return String.fromCharCode(code) + fill.repeat(code >= 97 ? code - 96 : 91 - code);
}

function fraction(lo: string, hi: string | null): string {
  let prefix = "";

  for (let i = 0; ; i++) {
    const lower = alphabet.indexOf(lo.charAt(i) || "0");
    const upper = hi === null ? 62 : alphabet.indexOf(hi.charAt(i));

    if (upper - lower > 1) return prefix + alphabet.charAt(Math.floor((lower + upper) / 2));
    prefix += alphabet.charAt(lower);

    if (lower < upper) hi = null;
  }
}

type IntegerPart = (key: string) => string | null;

function between(lo: string | null, hi: string | null, part: IntegerPart): string {
  if (lo !== null && hi !== null && lo >= hi) throw new RangeError("Invalid thread order bounds");

  if (lo === null && hi === null) return "a0";
  const a = lo === null ? null : part(lo);
  const b = hi === null ? null : part(hi);

  if ((lo !== null && a === null) || (hi !== null && b === null)) throw new RangeError("Invalid thread order key");

  if (a === null && b !== null && hi !== null) {
    const before = step(b, false);

    if (before !== null) return before;

    if (hi === b) throw new RangeError("Thread order space exhausted");

    return b + fraction("", hi.slice(b.length));
  }

  if (a === null || lo === null) throw new RangeError("Invalid lower thread order key");

  if (a === b && hi !== null) return a + fraction(lo.slice(a.length), hi.slice(a.length));
  const after = step(a, true);

  if (after !== null && (hi === null || after < hi)) return after;

  return a + fraction(lo.slice(a.length), null);
}

export function registerThreadFunctions(db: Database, integerPart: IntegerPart) {
  const options = { deterministic: true };
  db.function("thread_order_between", options, (lo: string | null, hi: string | null) => between(lo, hi, integerPart));
  db.function("branch_cleanup_path_key", options, (path: string | null, os: string | null) => {
    if (path === null || os === null) return null;
    let normalized = path;

    if (os === "win32") normalized = path.replaceAll("\\", "/");

    if (os === "win32" || os === "darwin") normalized = normalized.toLowerCase();

    return normalized.replace(/\/+$/, "") + "/";
  });
  db.function("canopy_remote_branch", options, (ref: string) =>
    ref.replace(/^(?:refs\/remotes\/)?[^/]+\//, "").toLowerCase(),
  );
  db.function("canopy_same_optional_json", options, (a: string | null, b: string | null) =>
    a === null || b === null ? a === b : jsonEqual(a, b),
  );
}
