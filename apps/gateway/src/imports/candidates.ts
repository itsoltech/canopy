import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { ui, type ImportProject, type ImportThreadSummary } from "@canopy/contracts";
import { agentCliName } from "@canopy/domain/import-look";
import { acpAgentBrand } from "@canopy/domain/acp-agents";
import { isSkillHarness } from "@canopy/domain/harnesses";
import { isWithinWorkspace, pathKey, pathStyle } from "../store/paths.ts";
import type { KnownSourceRow } from "./store.ts";

/**
 * Candidates of a scan (docs/import.md, "Przepływ"): filters, directory groups with a suggested target, and what a
 * thread can become after import. Pure: the caller brings the scan, the owner's workspaces on the worker and the
 * imports it already has.
 */

export interface WorkspaceRow {
  readonly id: string;
  readonly project_id: string;
  readonly project_name: string;
  readonly root_path: string;
}

export interface CandidateContext {
  readonly os: string;
  readonly projects: ReadonlyMap<string, ImportProject>;
  readonly workspaces: readonly WorkspaceRow[];
  readonly imports: ReadonlyMap<string, KnownSourceRow>;
  readonly nativeThreads: ReadonlyMap<string, string>;
  readonly duplicateClaudeSessions: ReadonlySet<string>;
}

/** Share of the source size Canopy stores: bookkeeping records (request caches, token counts) are skipped. */
const STORED_SHARE = new Map([
  ["claude", 0.4],
  ["codex", 0.5],
  ["grok", 0.7],
]);

export function sourceIdentity(rootId: string, cli: string, nativeId: string): string {
  return `${rootId}:${cli}:${nativeId}`;
}

const nativeClis = new Set(["claude", "codex", "grok"]);

/** Old T3 scans recorded no agent. Only explicit source identities override their original Codex fallback. */
export function importProvider(cli: string, sourceAgent?: string): string {
  if (cli === "t3") {
    if (acpAgentBrand(sourceAgent)) return "acp";

    return sourceAgent && isSkillHarness(sourceAgent) ? sourceAgent : "codex";
  }

  if (cli === "pi" || cli === "oh-my-pi") return "acp";

  return cli;
}

export function matches(summary: ImportThreadSummary, filter: ui.ImportCandidateFilter | undefined): boolean {
  if (!filter) return !summary.subagent;

  if (!filter.includeSubagents && summary.subagent) return false;

  if (filter.agentClis.length > 0 && !filter.agentClis.includes(summary.agentCli)) return false;

  if (filter.origins.length > 0 && !filter.origins.includes(summary.origin)) return false;
  const updated = summary.updatedAt ? timestampMs(summary.updatedAt) : 0;

  if (filter.since && updated < timestampMs(filter.since)) return false;

  if (filter.until && updated > timestampMs(filter.until)) return false;

  if (filter.directory && !within(summary.cwd, filter.directory)) return false;
  const search = filter.search.trim().toLowerCase();

  return !search || `${summary.title}\n${summary.preview}`.toLowerCase().includes(search);
}

function within(path: string, directory: string): boolean {
  const base = directory.replace(/[\\/]+$/, "");

  return path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}\\`);
}

/** The workspace that contains a directory (the deepest root), if the owner has one on this worker. */
export function workspaceFor(cwd: string, context: CandidateContext): WorkspaceRow | undefined {
  if (!cwd) return undefined;
  const style = pathStyle(context.os, cwd);

  return context.workspaces
    .filter((w) => isWithinWorkspace(cwd, w.root_path, style, context.os))
    .sort((a, b) => b.root_path.length - a.root_path.length)[0];
}

export function suggestion(
  cwd: string,
  exists: boolean,
  context: CandidateContext,
  sourceProjectDirectory: string,
): ui.ImportTarget {
  const project = context.projects.get(sourceProjectDirectory);

  if (!exists || (project && !project.available)) return create(ui.ImportTargetSchema, { kind: "missing", cwd });
  // A nested project or an external worktree belongs to its source checkout, even inside another workspace.
  const keyOf = (path: string) => pathKey(path, pathStyle(context.os, path), context.os);

  const workspace = project
    ? context.workspaces.find((w) => keyOf(w.root_path) === keyOf(project.directory))
    : workspaceFor(cwd, context);

  if (workspace)
    return create(ui.ImportTargetSchema, {
      kind: "workspace",
      projectId: workspace.project_id,
      workspaceId: workspace.id,
      projectName: workspace.project_name,
      cwd,
    });

  return create(ui.ImportTargetSchema, { kind: "create_project", projectName: project?.name ?? "", cwd });
}

export function hasReadableHistory(summary: ImportThreadSummary): boolean {
  return summary.agentCli !== "t3" || summary.bytes > 0n;
}

/** Why a thread can only be history after import; empty when it can continue where it left off. */
export function historyReason(summary: ImportThreadSummary, duplicates: ReadonlySet<string>): string {
  if (summary.agentCli === "claude" && duplicates.has(summary.nativeId))
    return "Another Claude directory uses the same session ID.";

  if (summary.agentCli === "t3" && summary.format === "partial-fork")
    return summary.bytes > 0n
      ? "Only messages written in this fork are available to import."
      : "This fork has no messages of its own, and its inherited history is unavailable.";

  if (summary.format === "empty") return "Nothing to import";

  if (summary.subagent) return "Subagent thread";

  if (!summary.cwd) return "The source did not identify a working directory.";

  if (!summary.cwdExists) return "Directory no longer exists";

  if (summary.format === "newer") return "Written by a newer CLI version";

  if (summary.format === "unknown") return "Unknown format version";

  if (!nativeClis.has(summary.agentCli)) return `${agentCliName(summary.agentCli)} conversations import as history.`;

  return "";
}

/** Only the append-only formats support extending a completed import from a newer snapshot. */
export function canAppend(summary: ImportThreadSummary, previous: KnownSourceRow): boolean {
  return (
    nativeClis.has(summary.agentCli) &&
    previous.status === "done" &&
    !!previous.thread_id &&
    !previous.own_turns &&
    historyBytes(summary) > BigInt(previous.bytes_done)
  );
}

export function previousImport(summary: ImportThreadSummary, context: CandidateContext) {
  return context.imports.get(sourceIdentity(summary.rootId, summary.agentCli, summary.nativeId));
}

export function candidateStatus(summary: ImportThreadSummary, context: CandidateContext): string {
  const previous = previousImport(summary, context);

  if (previous) return canAppend(summary, previous) ? "has_new_turns" : "imported";

  if (!hasReadableHistory(summary)) return "unavailable";

  return context.nativeThreads.has(`${summary.agentCli}:${summary.nativeId}`) ? "in_canopy" : "new";
}

/** Statuses the owner can choose: new threads and imported ones the CLI has added turns to. */
export function selectable(status: string): boolean {
  return status === "new" || status === "has_new_turns";
}

export function candidate(
  summary: ImportThreadSummary,
  context: CandidateContext,
  sourceDirectory = "",
): ui.ImportCandidate {
  const reason = historyReason(summary, context.duplicateClaudeSessions);

  return create(ui.ImportCandidateSchema, {
    sourceKey: summary.sourceKey,
    sourceDirectory,
    agentCli: summary.agentCli,
    nativeId: summary.nativeId,
    title: summary.title,
    preview: summary.preview,
    cwd: summary.cwd,
    cwdExists: summary.cwdExists,
    ...(summary.startedAt && { startedAt: summary.startedAt }),
    ...(summary.updatedAt && { updatedAt: summary.updatedAt }),
    bytes: summary.bytes,
    turns: summary.turns,
    origin: summary.origin,
    cliVersion: summary.cliVersion,
    status: candidateStatus(summary, context),
    continueMode: reason ? "history" : "native",
    reason,
    subagent: summary.subagent,
    flaggedSecrets: summary.flaggedSecrets,
    threadId:
      previousImport(summary, context)?.thread_id ??
      context.nativeThreads.get(`${summary.agentCli}:${summary.nativeId}`) ??
      "",
    gitBranch: summary.gitBranch,
    archived: summary.archived,
  });
}

export function groups(
  summaries: readonly ImportThreadSummary[],
  context: CandidateContext,
): MessageInitShape<typeof ui.ImportDirectoryGroupSchema>[] {
  const byDirectory = new Map<
    string,
    { threads: number; bytes: bigint; exists: boolean; sourceProjectDirectory: string; mixed: boolean }
  >();

  for (const s of summaries) {
    const sourceProjectDirectory = s.sourceProjectDirectory;

    const group = byDirectory.get(s.cwd) ?? {
      threads: 0,
      bytes: 0n,
      exists: s.cwdExists,
      sourceProjectDirectory,
      mixed: false,
    };

    if (group.exists !== s.cwdExists || group.sourceProjectDirectory !== sourceProjectDirectory) group.mixed = true;
    group.exists ||= s.cwdExists;
    group.threads += 1;
    group.bytes += s.bytes;
    byDirectory.set(s.cwd, group);
  }

  return [...byDirectory]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([directory, g]) => ({
      directory,
      threads: g.threads,
      bytes: g.bytes,
      exists: g.exists,
      sourceProjectDirectory: g.mixed ? "" : g.sourceProjectDirectory,
      suggestion: g.mixed
        ? create(ui.ImportTargetSchema, { kind: "per_thread" })
        : suggestion(directory, g.exists, context, g.sourceProjectDirectory),
    }));
}

export function estimatedBytes(summaries: readonly ImportThreadSummary[]): bigint {
  let total = 0;

  for (const s of summaries) total += Number(s.bytes) * (STORED_SHARE.get(s.agentCli) ?? 1);

  return BigInt(Math.round(total));
}

/** Newest first, then by title. */
export function byActivity(a: ImportThreadSummary, b: ImportThreadSummary): number {
  const at = (s: ImportThreadSummary) => (s.updatedAt ? timestampMs(s.updatedAt) : 0);

  return at(b) - at(a) || a.title.localeCompare(b.title);
}

/**
 * Size of the file the history is read from (the scan's snapshot): what an import's bytes_done is measured in. A
 * session's total size can include other files (Grok keeps several per session).
 */
export function historyBytes(summary: ImportThreadSummary): bigint {
  return summary.snapshot?.size ?? summary.bytes;
}
