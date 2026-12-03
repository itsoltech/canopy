import { timestampText } from "../sql-values.ts";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { ui, ImportThreadSummary } from "@canopy/contracts";
import { saveImportDirectory } from "../core/core-add-project.ts";
import { projectWorktrees } from "./project-worktrees.ts";
import type { GatewayCore } from "../core/core.ts";
import { InvalidError } from "../core/core-context.ts";
import { isWithinWorkspace, pathKey, pathStyle } from "../store/paths.ts";
import { hasReadableHistory, historyReason, matches, suggestion, type CandidateContext } from "./candidates.ts";
import { storedSnapshot, type ImportTargetJson, type NewItem } from "./store.ts";
import type { WorkerAnswers } from "./worker-answers.ts";

/**
 * What StartImport creates (docs/import.md, "Plan"): the selected threads of a scan, without the ones this owner
 * already imported, each with a target. A directory's target comes from the request or the suggestion: an existing
 * workspace of the owner on this worker (the thread keeps its directory inside it), a new project for the directory,
 * or "No project". Directories that no longer exist always go to "No project" as history.
 */

export interface Scratch {
  readonly projectId: string;
  readonly workspaceId: string;
}

export function selected(threads: readonly ImportThreadSummary[], selection: ui.ImportSelection | undefined) {
  if (!selection) return [];

  if (selection.allMatching) {
    const excluded = new Set(selection.excluded);

    return threads.filter((t) => hasReadableHistory(t) && matches(t, selection.filter) && !excluded.has(t.sourceKey));
  }

  const included = new Set(selection.included);

  return threads.filter((t) => hasReadableHistory(t) && included.has(t.sourceKey));
}

/** One target per source directory; projects asked for are created here (the worker checks the directory). */
export async function directoryTargets(
  core: GatewayCore,
  workerId: string,
  threads: readonly ImportThreadSummary[],
  request: ui.StartImportRequest,
  context: CandidateContext,
  scratch: () => Promise<Scratch>,
  answers: WorkerAnswers,
): Promise<Map<string, Omit<ImportTargetJson, "mode"> | "skip">> {
  const chosen = new Map(request.mappings.map((m) => [m.directory, m.target]));
  const excluded = new Set(request.excludedProjectDirectories.filter(Boolean));
  const known = { ...context, workspaces: [...context.workspaces] };
  const lookupWorktree = projectWorktrees(core, workerId, context.os, answers);

  type Place = Omit<ImportTargetJson, "mode"> | "skip";

  const places = new Map<string, Place>();
  const targets = new Map<string, Place>();
  let scratchPlace: Scratch | undefined;

  async function resolve(
    directory: string,
    exists: boolean,
    sourceProjectDirectory: string,
    t3: boolean,
  ): Promise<Place> {
    const requested = chosen.get(directory);
    // A group shown as No project stays there even if another directory explicitly creates this project later in the plan.
    const omitted = excluded.has(sourceProjectDirectory);
    const proposed = suggestion(directory, exists, omitted ? context : known, sourceProjectDirectory);
    const target = requested && (proposed.kind !== "missing" || requested.kind === "skip") ? requested : proposed;

    if (target.kind === "skip") return "skip";

    let workspace = target.kind === "workspace" ? known.workspaces.find((w) => w.id === target.workspaceId) : undefined;

    if (target.kind === "workspace" && !workspace)
      throw new InvalidError(`The project for ${directory} is not on this worker`);
    const source = known.projects.get(sourceProjectDirectory);

    if (target.kind === "create_project" && (requested || !omitted)) {
      const root = source?.directory || directory;
      const probed = answers.directory(workerId, root, source?.name);

      // This attempt ends without the worker's answer; the next one has it.
      if (!probed) return "skip";
      const result = await saveImportDirectory(core, probed);

      if (!result.project || !result.workspace) throw new InvalidError("The worker did not return a workspace.");
      workspace = {
        id: result.workspace.id,
        project_id: result.project.id,
        project_name: result.project.name,
        root_path: result.workspace.rootPath,
      };

      if (!known.workspaces.some((w) => w.id === result.workspace?.id)) known.workspaces.push(workspace);
    }

    if (!workspace) {
      scratchPlace ??= await scratch();

      return { ...scratchPlace, cwd: t3 ? "" : directory };
    }

    const place = { projectId: workspace.project_id, workspaceId: workspace.id };

    const style = pathStyle(context.os, workspace.root_path);
    const keyOf = (path: string) => pathKey(path, style, context.os);

    if (
      source &&
      keyOf(source.directory) === keyOf(workspace.root_path) &&
      keyOf(directory) !== keyOf(workspace.root_path)
    ) {
      const tree = await lookupWorktree(workspace, directory);

      if (tree) return { ...place, cwd: tree.path, worktreeId: tree.id };
    }

    const inside = isWithinWorkspace(directory, workspace.root_path, style, context.os);

    return { ...place, cwd: inside ? directory : workspace.root_path };
  }

  // Register source projects before generic CLI sessions at the same root can propose a folder name.
  for (const thread of threads.toSorted(
    (a, b) => Number(!!b.sourceProjectDirectory) - Number(!!a.sourceProjectDirectory),
  )) {
    const project = thread.sourceProjectDirectory;
    const t3 = thread.agentCli === "t3";
    const key = JSON.stringify([thread.cwd, thread.cwdExists, project, t3]);
    let place = places.get(key);

    if (!place) {
      place = await resolve(thread.cwd, thread.cwdExists, project, t3);
      places.set(key, place);
    }

    targets.set(thread.sourceKey, place);
  }

  answers.complete();

  return targets;
}

/** The items of a run: history when asked, when the source cannot continue, or when its CLI cannot yet. */
export function newItems(
  threads: readonly ImportThreadSummary[],
  targets: ReadonlyMap<string, Omit<ImportTargetJson, "mode"> | "skip">,
  mode: "continue" | "history",
  duplicateClaudeSessions: ReadonlySet<string>,
): NewItem[] {
  return threads.flatMap((t) => {
    const target = targets.get(t.sourceKey);

    if (!target || target === "skip") return [];
    const native = mode === "continue" && !historyReason(t, duplicateClaudeSessions) && target.cwd === t.cwd;

    return [
      {
        agentCli: t.agentCli,
        rootId: t.rootId,
        nativeId: t.nativeId,
        sourceKey: t.sourceKey,
        title: t.title || t.preview,
        cwd: t.cwd,
        snapshot: storedSnapshot(t.snapshot),
        target: {
          ...target,
          mode: native ? "native" : "history",
          cliVersion: t.cliVersion,
          ...(t.agentCli === "t3" && {
            sourceAgent: t.sourceAgent,
            sourceModel: t.sourceModel,
            sourceInstance: t.sourceInstance,
            sourceBranch: t.gitBranch,
            ...(t.startedAt && { sourceCreatedAt: timestampText(t.startedAt) }),
            ...(!t.archived && t.snoozedUntil && { snoozedUntil: timestampDate(t.snoozedUntil).toISOString() }),
            ...(t.archived && { archivedAt: t.archivedAt ? timestampText(t.archivedAt) : new Date().toISOString() }),
          }),
        },
        bytes: t.bytes,
      },
    ];
  });
}
