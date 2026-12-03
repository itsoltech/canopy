import { create, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY } from "@canopy/domain/release/protocol";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { posix, win32 } from "node:path";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { pathStyle } from "../store/paths.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { adoptLegacyPage, listLegacySources, type LegacySource } from "./legacy-store.ts";

const PASS_MS = 2_000;
const RETRY_MS = 30_000;
const MAX_PAGES_PER_PASS = 32;
const MAX_ISSUE_BYTES = 512 * 1024;

type Failure = { message: string; at: number };

type Failures = { worker?: Failure; sources: Map<string, Failure> };

// A reconnect tries again immediately. Errors for one checkout never delay another on the same link.
const failures = new WeakMap<WorkerConnection, Failures>();

function failureFor(core: GatewayCore, source: LegacySource) {
  const connection = core.link.connections.get(source.worker_id);
  const state = connection && failures.get(connection);

  return state?.worker ?? state?.sources.get(source.id);
}

function locatedIssue(source: LegacySource, message: string, relative = "", slug = "") {
  const paths = pathStyle("", source.checkout) === "win32" ? win32 : posix;
  const path = paths.join(source.checkout, relative);

  return create(ui.ProjectAgentRoleIssueSchema, { path: `${source.worker_name} · ${path}`, message, slug });
}

function listIssues(core: GatewayCore, rows: readonly LegacySource[], slug?: string) {
  const issues: ui.ProjectAgentRoleIssue[] = [];
  const reportedWorkers = new Set<string>();
  let more = false;
  let size = 0;
  let omitted = 0;

  // Leave room for the catalogue itself. Detailed per-file issues stay on their source checkpoints.
  function include(issue: ui.ProjectAgentRoleIssue) {
    if (!omitted) size += toBinary(ui.ProjectAgentRoleIssueSchema, issue).length + 8;

    if (size > MAX_ISSUE_BYTES) omitted++;
    else issues.push(issue);
  }

  for (const source of rows) {
    for (const issue of source.issues)
      if (!slug || issue.slug === slug) include(locatedIssue(source, issue.message, issue.path, issue.slug));

    if (source.completed || slug) continue;
    const connection = core.link.connections.get(source.worker_id);
    let workerMessage = "";

    if (!connection?.isOpen) workerMessage = "Reconnect this computer to check its existing role files.";
    else if (!connection.hello.capabilities.includes(PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY))
      workerMessage = "Update this computer’s worker to import its existing role files.";
    else workerMessage = failures.get(connection)?.worker?.message ?? "";

    if (workerMessage) {
      if (!reportedWorkers.has(source.worker_id))
        include(create(ui.ProjectAgentRoleIssueSchema, { path: source.worker_name, message: workerMessage }));
      reportedWorkers.add(source.worker_id);
      continue;
    }

    const failure = failureFor(core, source);

    if (failure) include(locatedIssue(source, failure.message));
    else more = true;
  }

  if (more)
    include(
      create(ui.ProjectAgentRoleIssueSchema, {
        message: "Some older checkouts still need to be checked for role files. Refresh to continue.",
      }),
    );

  if (omitted)
    issues.push(
      create(ui.ProjectAgentRoleIssueSchema, {
        slug: slug ?? "",
        message: `Showing ${issues.length} of ${issues.length + omitted} import notices. Check the .agents/agents folders in your project checkouts for the remaining files.`,
      }),
    );

  return issues;
}

async function readSource(
  core: GatewayCore,
  projectId: string,
  source: LegacySource,
  connection: WorkerConnection,
  pass: { deadline: number; pages: number },
  signal?: AbortSignal,
) {
  const { actions, options } = core[coreState];
  const state: Failures = failures.get(connection) ?? { sources: new Map<string, Failure>() };
  failures.set(connection, state);
  let cursor = source.cursor;

  while (pass.pages > 0) {
    const timeout = pass.deadline - Date.now();

    if (timeout < 100) return;
    pass.pages--;

    const result = await connection
      .sendCommand(
        {
          case: "projectAgentRoles",
          value: {
            checkout: source.checkout,
            action: { case: "readDocuments", value: { cursor, skipMissingWorktree: source.is_worktree } },
          },
        },
        timeout,
        undefined,
        undefined,
        undefined,
        signal,
      )
      // A missing reply produces the retryable role-file status below.
      .catch(() => undefined);

    signal?.throwIfAborted();

    if (!result) {
      state.worker = {
        at: Date.now(),
        message: "The worker did not respond while checking existing role files. Try again later.",
      };

      return;
    }

    delete state.worker;
    const page = result.projectAgentRoleDocuments;

    if (!result.ok || !page || (page.nextCursor && page.nextCursor <= cursor)) {
      state.sources.set(source.id, {
        at: Date.now(),
        message: result.errorMessage || "Could not read this checkout’s role files. Try again later.",
      });

      return;
    }

    state.sources.delete(source.id);

    const consumed = await actions.run(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        adoptLegacyPage(sql, options.userId, projectId, source, cursor, page, core.computers?.config?.store.key),
      ),
    );

    if (!consumed || !page.nextCursor) return;
    cursor = page.nextCursor;
  }
}

/** Called after the catalogue resolves the owner's active project and checks its role setting. */
export async function adoptLegacyRoles(core: GatewayCore, projectId: string, signal?: AbortSignal, slug?: string) {
  const { actions, options } = core[coreState];

  const sources = () =>
    actions.run(Effect.flatMap(SqlClient.SqlClient, (sql) => listLegacySources(sql, options.userId, projectId)));

  const rows = await sources();
  const pending = rows.filter((source) => !source.completed);
  const lastFailure = (source: LegacySource) => failureFor(core, source)?.at ?? 0;
  // Healthy sources go first even when accesses are farther apart than the retry interval.
  pending.sort((a, b) => lastFailure(a) - lastFailure(b));
  const pass = { deadline: Date.now() + PASS_MS, pages: MAX_PAGES_PER_PASS };

  for (const source of pending) {
    signal?.throwIfAborted();

    if (!pass.pages || Date.now() >= pass.deadline) break;
    const connection = core.link.connections.get(source.worker_id);

    if (!connection?.isOpen || !connection.hello.capabilities.includes(PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY))
      continue;

    if (lastFailure(source) > Date.now() - RETRY_MS) continue;
    await readSource(core, projectId, source, connection, pass, signal);
  }

  return listIssues(core, pass.pages < MAX_PAGES_PER_PASS ? await sources() : rows, slug);
}
