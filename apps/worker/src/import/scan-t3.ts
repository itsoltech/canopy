import { join, resolve } from "node:path";
import { maskText } from "./masking.ts";
import { previewOf, summary, timeMs, type ScanContext, type SummaryInit } from "./scan-types.ts";
import type { ImportRootPath } from "./source-key.ts";
import { openT3, t3Stores, type T3Store } from "./t3-database.ts";
import { hasProjection, t3Threads, type Projection, type T3Thread } from "./t3-projection.ts";

import { t3Transcript } from "./t3-transcript.ts";

export function t3ImportHome(home: string, env: Readonly<NodeJS.ProcessEnv>) {
  const override = env["T3CODE_HOME"]?.trim();
  const base = override?.startsWith("~/") ? join(home, override.slice(2)) : override;

  return resolve(base === "~" ? home : base || join(home, ".t3"), "userdata");
}

function t3SourcePath(root: ImportRootPath, store: T3Store, version: Projection, id: string) {
  return join(root.path, store, version, Buffer.from(id).toString("base64url"));
}

export function* scanT3(root: ImportRootPath, context: ScanContext): Generator<SummaryInit> {
  // The old database may still exist after upgrade. The newest projection owns each ID, including deletions.
  const seen = new Set<string>();

  for (const store of t3Stores) {
    if (context.full()) return;

    try {
      using source = openT3(root.path, store);

      if (!source) continue;

      const versions = (["v2", "v1"] as const).filter((version) => hasProjection(source, version));

      if (!versions.length) context.skipped++;

      for (const version of versions) {
        for (const thread of t3Threads(source, version)) {
          if (context.full()) return;

          if (seen.has(thread.id)) continue;
          seen.add(thread.id);

          if (thread.deleted) continue;

          try {
            const digest = t3Transcript(source, version, thread, context.full);

            if (!digest) return;
            source.check();

            if (digest.snapshot.size > 0n || thread.forkType)
              yield summarize(root, store, version, context, thread, digest);
          } catch {
            context.skipped++;
          }
        }
      }
    } catch {
      context.skipped++;
    }
  }
}

function summarize(
  root: ImportRootPath,
  store: T3Store,
  version: Projection,
  context: ScanContext,
  thread: T3Thread,
  data: NonNullable<ReturnType<typeof t3Transcript>>,
) {
  let flagged = 0;

  const mask = (value: string) => maskText(value, context.masker, () => flagged++);

  // The native id is also encoded in the signed source key. Never emit a credential used as an identifier.
  if (!thread.id || thread.id.length > 1024 || mask(thread.id) !== thread.id) throw new Error("invalid T3 thread id");
  const title = previewOf(context.masker, { text: thread.title }, (e) => String(e["text"]));

  const preview = title.text
    ? { text: "", found: 0 }
    : previewOf(context.masker, { text: data.firstPrompt }, (e) => String(e["text"]));

  const updatedMs = timeMs(thread.updated);

  const entry = summary(root, context, {
    path: t3SourcePath(root, store, version, thread.id),
    nativeId: thread.id,
    cwd: mask(thread.cwd),
    parentNativeId: mask(thread.parent),
    subagent: !!thread.subagent,
    gitBranch: mask(thread.branch),
    title: title.text,
    preview: preview.text,
    archived: !!thread.archived,
    startedMs: timeMs(thread.created),
    ...(updatedMs !== undefined && { updatedMs }),
    format: "supported",
    origin: "app",
    cliVersion: "",
    empty: data.snapshot.size === 0n,
    flagged: flagged + title.found + preview.found,
    turns: data.turns,
    snapshot: data.snapshot,
    bytes: Number(data.snapshot.size),
  });

  return data.partial ? { ...entry, format: "partial-fork" } : entry;
}
