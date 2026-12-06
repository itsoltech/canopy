import { File, Paths } from "expo-file-system";
import { isJsonArray, isJsonObject, isNumber, isString, parseJson } from "@canopy/domain/json";
import type { VisualState } from "@canopy/domain/visuals";

/**
 * Local control state per visual version, cached on this phone only: 64 entries and 256 KiB, oldest first out.
 * Never synced or sent anywhere; a cleared cache or a new version starts from the visual's initial state. The
 * WebView host checks every entry against its spec before a visual gets it back.
 */
const MAX_ENTRIES = 64;
const MAX_BYTES = 256 * 1024;
const SAVE_DEBOUNCE_MS = 250;
const file = () => new File(Paths.cache, "visual-state.json");

let entries: { key: string; state: VisualState; json: string }[] | undefined;
let loading: Promise<void> | undefined;
let writing = Promise.resolve();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

// Bumped by a clear, so a read that started before it can't bring the old entries back.
let generation = 0;

function parse(raw: string): { key: string; state: VisualState; json: string }[] {
  const stored = parseJson(raw);

  if (!isJsonArray(stored)) return [];

  return stored.flatMap((entry) => {
    if (!isJsonArray(entry) || !isString(entry[0]) || !isJsonObject(entry[1])) return [];

    const state: VisualState = Object.fromEntries(
      Object.entries(entry[1]).filter(
        (pair): pair is [string, string | number | boolean] =>
          isString(pair[1]) || isNumber(pair[1]) || pair[1] === true || pair[1] === false,
      ),
    );

    const key = entry[0];

    return [{ key, state, json: JSON.stringify([key, state]) }];
  });
}

/** Reads the cache file once; later reads come from memory. */
export function loadVisualStates(): Promise<void> {
  const started = generation;

  loading ??= (async () => {
    let read: { key: string; state: VisualState; json: string }[] = [];

    try {
      const stored = file();
      read = stored.exists ? parse(await stored.text()) : [];
    } catch {
      read = [];
    }

    if (started === generation) entries = read;
  })();

  return loading;
}

export function savedVisualState(visualId: string, version: number): VisualState | undefined {
  return entries?.find((entry) => entry.key === `${visualId}@${version}`)?.state;
}

export function saveVisualState(visualId: string, version: number, state: VisualState): void {
  const key = `${visualId}@${version}`;
  const json = JSON.stringify([key, state]);
  const next = [...(entries ?? []).filter((entry) => entry.key !== key), { key, state, json }];
  // Total JSON array length is `[` + entries joined by `,` + `]`.
  let totalLength = 2 + next.reduce((sum, entry) => sum + entry.json.length, 0) + Math.max(0, next.length - 1);

  while (next.length > MAX_ENTRIES || totalLength > MAX_BYTES) {
    const removed = next.shift();

    if (!removed) break;
    totalLength -= removed.json.length + (next.length ? 1 : 0);
  }

  entries = next;
  const scheduledGeneration = generation;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;

    if (scheduledGeneration !== generation || !entries) return;
    const text = `[${entries.map((entry) => entry.json).join(",")}]`;
    writing = writing
      .then(async () => {
        if (scheduledGeneration !== generation) return;
        const stored = file();

        if (!stored.exists) stored.create();
        await stored.write(text);
      })
      // Storage full or unavailable: the visual keeps working from its initial state.
      .catch(() => undefined);
  }, SAVE_DEBOUNCE_MS);
}

/** Unpairing and a new pairing drop the previous gateway's control state, in memory and on disk. */
export async function clearVisualStates(): Promise<void> {
  generation++;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  entries = [];
  loading = Promise.resolve();

  await (writing = writing
    .then(() => {
      const stored = file();

      if (stored.exists) stored.delete();
    })
    .catch(() => undefined));
}
