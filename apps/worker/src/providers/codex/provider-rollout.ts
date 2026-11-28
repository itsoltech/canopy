import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { copiedFiles, PrivateCopy, removeCopy } from "../../import/copy.ts";
import { normalizedLines } from "../../import/codex-provider.ts";
import { headLines, parseLine, prefixSha, sourceStat, tailLines } from "../../import/read.ts";
import { jsonObject } from "../json.ts";
import { nativeRollout } from "./recovery-rollout.ts";

/** A shared native ID alone cannot distinguish a private rollout from a conflicting CLI/import copy. */
export function switchRollout(
  recorded: string,
  candidate: string,
  active: string,
  provider: string,
  cli: boolean,
  lastTurn: string,
) {
  const native = nativeRollout(recorded, candidate);

  if (!native) return;
  const root = realpathSync(native.home);
  const shared = root === realpathSync(active);

  const present = native.locations.flatMap((dir) => {
    const path = join(root, dir, native.name);

    return [path, path + ".zst"].filter((file) => existsSync(file));
  });

  if (present.length !== 1 || present[0]!.endsWith(".zst")) return;

  if (
    !shared &&
    native.locations.some((dir) => {
      const path = join(active, dir, native.name);

      return existsSync(path) || existsSync(path + ".zst");
    })
  )
    return;
  const file = { root, path: present[0]! };
  const stat = sourceStat(file);

  if (stat.nlink !== 1) return;
  const first = parseLine(headLines(file, 1024 * 1024, stat.size)[0] ?? "");
  const meta = jsonObject(first?.["payload"]);

  if (first?.["type"] !== "session_meta" || meta?.["id"] !== candidate) return;

  // Resume only through a finish recorded by both the worker and the native harness. A replaced or
  // truncated copy can still carry a correct session_meta header and a correct filename.
  const lastEnd = tailLines(file, 1024 * 1024, stat.size)
    .map(parseLine)
    .map((row) => jsonObject(row?.["payload"]))
    .findLast(
      (payload) =>
        payload?.["type"] === "task_started" ||
        payload?.["type"] === "task_complete" ||
        payload?.["type"] === "turn_aborted",
    );

  if (lastEnd?.["type"] === "task_started" || lastEnd?.["turn_id"] !== lastTurn) return;

  if (shared && meta["model_provider"] === provider)
    return { id: candidate, file: { ...file, dev: stat.dev, ino: stat.ino } };

  // Normalize only a new file in a private target home. The source rollout and both indexes stay intact.
  if (cli) return;
  const id = Bun.randomUUIDv7();
  const name = native.name.replace(candidate, id);

  const rel = join(
    native.locations.find((dir) => dir.startsWith("sessions"))!,
    name,
  );

  const temp = mkdtempSync(join(tmpdir(), "canopy-switch-rollout-"));
  const manifest = join(temp, "copy.json");

  try {
    const copy = new PrivateCopy(active, manifest);

    try {
      copy.write(rel, normalizedLines(file, stat.size, candidate, provider, id));
      const after = sourceStat(file);

      if (
        after.dev !== stat.dev ||
        after.ino !== stat.ino ||
        after.size !== stat.size ||
        after.mtimeMs !== stat.mtimeMs
      )
        return;
      copy.commit({ size: String(stat.size), prefixSha256: prefixSha(file, stat.size) });
    } finally {
      copy.abort();
    }

    if (!copiedFiles(manifest, active)?.files.includes(rel))
      throw new Error("The target rollout lost its copy binding.");
    const copied = { root: realpathSync(active), path: join(realpathSync(active), rel) };
    const written = sourceStat(copied);

    return { id, file: { ...copied, dev: written.dev, ino: written.ino }, path: copied.path };
  } catch (error) {
    removeCopy(manifest, active);
    throw error;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** The target index must resolve to the recorded rollout, including after unarchiving moved it. */
export function openedSwitchRollout(
  path: string | null,
  id: string,
  expected: { root: string; path: string; dev: number; ino: number },
) {
  const opened = path && nativeRollout(path, id);

  if (!opened || opened.name !== basename(expected.path) || realpathSync(opened.home) !== expected.root) return false;

  // Resolve every directory component without following links before trusting a native path.
  const stat = sourceStat({ root: expected.root, path: join(expected.root, opened.locations[0]!, opened.name) });

  return stat.nlink === 1 && stat.dev === expected.dev && stat.ino === expected.ino;
}
