import type { ImportProject } from "@canopy/contracts";
import { join, resolve } from "node:path";
import { maskText } from "./masking.ts";
import { previewOf, summary, timeMs, timestamp, type ScanContext, type SummaryInit } from "./scan-types.ts";
import type { ImportRootPath } from "./source-key.ts";
import { openT3, t3Stores, type T3Store } from "./t3-database.ts";
import { hasProjection, t3Threads, type Projection, type T3Thread } from "./t3-projection.ts";

import { t3Directory, readT3Projects } from "./t3-projects.ts";
import { t3Transcript } from "./t3-transcript.ts";
import { t3Agent, t3ModelId, t3ProviderAgents } from "./t3-provider.ts";

export function t3ImportHome(home: string, env: Readonly<NodeJS.ProcessEnv>) {
  const override = env["T3CODE_HOME"]?.trim();
  const base = override?.startsWith("~/") ? join(home, override.slice(2)) : override;

  return resolve(base === "~" ? home : base || join(home, ".t3"), "userdata");
}

function t3SourcePath(root: ImportRootPath, store: T3Store, version: Projection, id: string) {
  return join(root.path, store, version, Buffer.from(id).toString("base64url"));
}

export function* scanT3(root: ImportRootPath, context: ScanContext, projects: ImportProject[]): Generator<SummaryInit> {
  // The old database may still exist after upgrade. The newest projection owns each ID, including deletions.
  const seen = new Set<string>();
  const agents = t3ProviderAgents(root);
  const inventory = new Map<string, ImportProject | null>();
  const directories = new Set<string>();

  for (const store of t3Stores) {
    if (context.full()) return;

    try {
      using source = openT3(root.path, store);

      if (!source) continue;

      if (!readT3Projects(source, context, inventory, directories, projects)) return;

      const versions = (["v2", "v1"] as const).filter((version) => hasProjection(source, version));

      if (!versions.length && !source.tables.has("projection_projects")) context.skipped++;

      for (const version of versions) {
        for (const thread of t3Threads(source, version)) {
          if (context.full()) return;

          if (seen.has(thread.id)) continue;
          seen.add(thread.id);

          const project = inventory.get(thread.project);

          if (thread.deleted || project === null) continue;

          try {
            const digest = t3Transcript(source, version, thread, context.full);

            if (!digest) return;
            source.check();

            if (digest.snapshot.size > 0n || thread.forkType)
              yield summarize(
                root,
                store,
                version,
                context,
                thread,
                digest,
                project,
                thread.driver && thread.driverInstance === thread.instance
                  ? t3Agent(thread.driver)
                  : (agents.get(thread.instance) ?? ""),
              );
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
  project: ImportProject | undefined,
  sourceAgent: string,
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

  const sourceInstance =
    sourceAgent && /^[a-z][a-z0-9_-]{0,63}$/i.test(thread.instance) && mask(thread.instance) === thread.instance
      ? thread.instance
      : "";

  const sourceModel =
    sourceAgent && (!thread.modelInstance || thread.modelInstance === thread.instance)
      ? t3ModelId(mask(thread.model))
      : "";

  const place =
    project && thread.worktree
      ? t3Directory(thread.worktree, context.masker)
      : (project ?? { directory: "", available: false });

  const entry = summary(root, context, {
    path: t3SourcePath(root, store, version, thread.id),
    nativeId: thread.id,
    cwd: place.directory,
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

  return {
    ...entry,
    sourceAgent,
    sourceInstance,
    sourceModel,
    archivedAt: timestamp(timeMs(thread.archived)),
    snoozedUntil: timestamp(timeMs(thread.snoozedUntil)),
    cwdExists: place.available && !!project?.available,
    sourceProjectDirectory: project?.directory ?? "",
    ...(data.partial && { format: "partial-fork" }),
  };
}
