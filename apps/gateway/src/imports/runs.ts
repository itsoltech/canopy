import { backgroundFailure } from "../background-failure.ts";
import { afterDatabaseCommit } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { ui, type ImportScan, type ImportThreadSummary } from "@canopy/contracts";
import { requireThreadModule } from "../core/thread-module-runtime.ts";
import { coreState, describeError, InvalidError, violates } from "../core/core-context.ts";
import { coreWorkerQuery } from "../core/core-mentions.ts";
import type { CliImports } from "./index.ts";
import { ThreadContinued } from "./append.ts";
import { canAppend, candidateStatus, previousImport } from "./candidates.ts";
import { releaseMissingT3Accounts } from "./t3-account-receipts.ts";
import { libraryCandidates } from "./library.ts";
import { planLibrary } from "./library-plan.ts";
import { LibraryApply } from "./library-apply.ts";
import { libraryItems, libraryItemsOf, setLibraryStatus } from "./library-store.ts";
import { directoryTargets, newItems, selected, type Scratch } from "./plan.ts";
import type { ImportRunner } from "./runner.ts";
import { createRun, itemSummaries, runs, storedSnapshot, toUiRun, type KnownSourceRow, type NewItem } from "./store.ts";
import { cancelRun, releaseDeleted, resumeRun, undoRun } from "./transitions.ts";
import { planWithWorkerAnswers, type WorkerAnswers } from "./worker-answers.ts";

interface ThreadSelection {
  readonly scan: ImportScan;
  readonly chosen: readonly ImportThreadSummary[];
  readonly request: ui.StartImportRequest;
  readonly mode: "continue" | "history";
  readonly answers: WorkerAnswers;
}

/**
 * Import runs on the gateway (docs/import.md, "Przebieg"): StartImport turns a scan selection into a run, the runner
 * imports it, and the owner can watch, cancel, resume (failed threads again, a paused run at once) or undo it.
 */
export class ImportRuns {
  readonly #imports: CliImports;
  readonly #runner: ImportRunner;
  readonly #ownerId: () => string;
  readonly #library: LibraryApply;

  constructor(imports: CliImports, runner: ImportRunner, ownerId: () => string) {
    this.#imports = imports;
    this.#runner = runner;
    this.#ownerId = ownerId;
    this.#library = new LibraryApply(imports.core, (use) => imports.sql(use));
  }

  async start(request: ui.StartImportRequest): Promise<ui.ImportRun> {
    const stored = this.#imports.stored(request.scanId);
    const worker = await this.#imports.worker(stored.workerId);
    const ownerId = this.#ownerId();
    const chosen = selected(stored.scan.threads, request.selection);

    if (chosen.length === 0 && request.library.length === 0)
      throw new InvalidError("Choose at least one thread or setting to import.");

    const context = request.library.length ? await this.#imports.libraryContext(stored) : undefined;

    const library = context
      ? planLibrary(stored.scan.library, libraryCandidates(stored.scan.library, context), request.library, context)
      : [];

    const mode = request.mode === "history" ? "history" : "continue";

    const id = Bun.randomUUIDv7();
    const core = this.#imports.core;

    if (chosen.length) await this.#imports.sql((sql) => releaseDeleted(sql, ownerId, worker.id));

    try {
      // Implicit project/worktree creation belongs to this admission. A rejected mapping or racing run
      // must roll it back with the run. Module admission precedes config and import row locks.
      // The worker is asked about directories and worktrees outside the transaction (worker-answers.ts).
      await planWithWorkerAnswers(core, async (answers) => {
        await requireThreadModule(core);

        const { planned, alreadyImported } = await this.#planThreads(
          worker,
          { scan: stored.scan, chosen, request, mode, answers },
          library.length > 0,
        );

        await this.#imports.sql((sql) => releaseMissingT3Accounts(sql, ownerId, worker.id, library));
        await this.#imports.sql((sql) =>
          createRun(sql, {
            id,
            ownerId,
            workerId: worker.id,
            mode,
            alreadyImported,
            items: planned,
            library,
          }),
        );
      });
    } catch (cause) {
      if (violates(cause, "import_runs_active") || violates(cause, "import_runs.worker_id"))
        throw new InvalidError(`An import is already running on ${worker.name}. Wait for it, or cancel it.`);

      if (
        violates(cause, "import_items_source") ||
        violates(
          cause,
          "import_items.owner_user_id, import_items.worker_id, import_items.root_id, import_items.agent_cli, import_items.native_id",
        )
      )
        throw new InvalidError("Some of these threads are being imported already. Scan again.");

      if (
        violates(cause, "import_library_source") ||
        violates(
          cause,
          "import_library_items.owner_user_id, import_library_items.worker_id, import_library_items.root_id, import_library_items.agent_cli, import_library_items.kind, import_library_items.name, import_library_items.digest",
        )
      )
        throw new InvalidError("Some of these settings are imported already. Scan again.");
      throw cause;
    }

    afterDatabaseCommit(this.#imports.core[coreState].options.runtime, () => {
      void this.#runner.drive(id);
    });

    return this.get(create(ui.ImportRunRequestSchema, { runId: id }));
  }

  /** Thread items of a run: new threads with their targets, and threads the CLI added turns to. */
  async #planThreads(
    worker: ui.Worker,
    { scan, chosen, request, mode, answers }: ThreadSelection,
    withLibrary: boolean,
  ): Promise<{ planned: NewItem[]; alreadyImported: number }> {
    if (chosen.length === 0) return { planned: [], alreadyImported: 0 };
    const workerId = worker.id;

    const context = await this.#imports.context(worker, scan);
    const fresh = chosen.filter((t) => candidateStatus(t, context) === "new");

    // Imported, untouched in Canopy, and the CLI added turns since: the same thread gets them.
    const grown = chosen.flatMap((t) => {
      const k = previousImport(t, context);

      return k && canAppend(t, k) ? [appendItem(t, k)] : [];
    });

    const alreadyImported = chosen.length - fresh.length - grown.length;

    if (fresh.length === 0 && grown.length === 0) {
      if (withLibrary) return { planned: [], alreadyImported };
      throw new InvalidError("These threads are already imported.");
    }

    const targets = await directoryTargets(
      this.#imports.core,
      workerId,
      fresh,
      request,
      context,
      () => this.#scratch(workerId),
      answers,
    );

    const planned: NewItem[] = [...newItems(fresh, targets, mode, context.duplicateClaudeSessions), ...grown];

    if (planned.length === 0 && !withLibrary)
      throw new InvalidError("Every chosen directory is skipped. Choose a target for one.");

    return { planned, alreadyImported };
  }

  async list(): Promise<ui.ListImportRunsResponse> {
    const rows = await this.#imports.sql((sql) => runs(sql, this.#ownerId()));

    const library = Map.groupBy(
      await this.#imports.sql((sql) =>
        libraryItemsOf(
          sql,
          rows.map((r) => r.id),
        ),
      ),
      (l) => l.run_id,
    );

    return create(ui.ListImportRunsResponseSchema, {
      runs: rows.map((r) => toUiRun(r, [], library.get(r.id) ?? [])),
    });
  }

  async get(request: ui.GetImportRunRequest | ui.ImportRunRequest): Promise<ui.ImportRun> {
    const run = (await this.#imports.sql((sql) => runs(sql, this.#ownerId(), checkedId(request.runId))))[0];

    if (!run) throw new InvalidError("Import not found");
    const withItems = "items" in request && request.items;

    return toUiRun(
      run,
      withItems ? await this.#imports.sql((sql) => itemSummaries(sql, run.id)) : [],
      await this.#imports.sql((sql) => libraryItems(sql, run.id)),
    );
  }

  async cancel(request: ui.ImportRunRequest): Promise<ui.ImportRun> {
    const run = await this.get(request);

    if (run.status === "running" || run.status === "paused") {
      const removed = await this.#imports.sql((sql) => cancelRun(sql, this.#ownerId(), run.id));

      if (removed.length > 0) await this.#imports.core.threadsChanged(removed);
    }

    return this.get(request);
  }

  async resume(request: ui.ImportRunRequest): Promise<ui.ImportRun> {
    const run = await this.get(request);

    if (!["paused", "completed", "failed"].includes(run.status)) return run;
    await this.#imports.worker(run.workerId);

    // The state is checked again with the run locked: a Cancel or Undo that got there first stays.
    if (await this.#imports.sql((sql) => resumeRun(sql, this.#ownerId(), run.id)))
      afterDatabaseCommit(this.#imports.core[coreState].options.runtime, () => {
        void this.#runner.drive(run.id);
      });

    return this.get(request);
  }

  /** Deletes the run's threads through the thread lifecycle. A running run is cancelled first. */
  async undo(request: ui.ImportRunRequest): Promise<ui.ImportRun> {
    let run = await this.get(request);

    // Undone already: settings and library items whose removal failed are tried again.
    if (run.status === "undone") {
      await this.#undoLibrary(run.id);

      return this.get(request);
    }

    if (run.status === "running" || run.status === "paused") run = await this.cancel(request);
    await this.#runner.drive(run.id);

    // The run is undone in one transaction first (nothing can resume it after): threads it appended to go back to
    // what the earlier import left, or nothing changes when one went on after it. Then the threads it created go.
    const undone = await this.#imports
      .sql((sql) => undoRun(sql, this.#ownerId(), run.id))
      .catch((cause: unknown) => {
        throw cause instanceof ThreadContinued ? new InvalidError(cause.message) : cause;
      });

    if (undone.undone) await this.#removeCopies(run.id, run.workerId);

    for (const threadId of undone.created) await this.#imports.core.deleteThread(threadId);

    if (undone.reverted.length > 0) await this.#imports.core.threadsChanged(undone.reverted);

    await this.#undoLibrary(run.id);

    return this.get(request);
  }

  /**
   * Settings and library items, newest first: each goes back to what it was, unless it changed after the import
   * (then it stays and is marked kept). The restore and the item's state commit together. One that fails stays done
   * with the reason, the others go on, and Undo of the undone run tries it again.
   */
  async #undoLibrary(runId: string): Promise<void> {
    const rows = (await this.#imports.sql((sql) => libraryItems(sql, runId))).filter((r) => r.status === "done");
    let failed = 0;

    for (const row of rows.toReversed()) {
      try {
        await this.#library.undo(row);
      } catch (cause) {
        failed += 1;
        const error = `Could not put this back: ${describeError(cause)}`;
        await this.#imports.sql((sql) => setLibraryStatus(sql, row, "done", { error }));
      }
    }

    if (failed > 0)
      throw new InvalidError(
        `${failed === 1 ? "1 setting" : `${failed} settings`} could not be put back. Choose Remove imported items again.`,
      );
  }

  /**
   * The private copies native threads resumed from; a thread that took turns in Canopy keeps its copy (restoring
   * the deleted thread continues it). Best effort: an offline worker keeps them in its private home.
   */
  async #removeCopies(runId: string, workerId: string): Promise<void> {
    const copies = await this.#imports.sql(
      (sql) => sql<{ agent_cli: string; provider_thread_id: string; provider_profile_id: string | null }>`
        SELECT ti.agent_cli, t.provider_thread_id, t.provider_profile_id FROM import_items i
          JOIN thread_imports ti ON ti.thread_id = i.thread_id JOIN threads t ON t.id = i.thread_id
         WHERE i.run_id = ${runId} AND i.base IS NULL AND t.provider_thread_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.trigger <> 'import')`,
    );

    for (const copy of copies) {
      await coreWorkerQuery(
        this.#imports.core,
        workerId,
        {
          case: "removeImportedCopy",
          value: {
            agentCli: copy.agent_cli,
            profileId: copy.provider_profile_id ?? "",
            sessionId: copy.provider_thread_id,
          },
        },
        30_000,
      ).catch(backgroundFailure("Could not remove the imported session copy"));
    }
  }

  /** This worker's place for threads without a project (Hello.scratch_root). */
  async #scratch(workerId: string): Promise<Scratch> {
    const ownerId = this.#ownerId();

    const rows = await this.#imports.sql(
      (sql) => sql<{ id: string; project_id: string }>`
        SELECT pw.id, pw.project_id FROM project_workspaces pw JOIN projects p ON p.id = pw.project_id
         WHERE p.kind = 'scratch' AND p.owner_user_id = ${ownerId} AND pw.worker_id = ${workerId}
           AND pw.archived_at IS NULL LIMIT 1`,
    );

    const place = rows[0];

    if (!place) throw new InvalidError("This worker has no place for threads without a project. Update the worker.");

    return { projectId: place.project_id, workspaceId: place.id };
  }
}

function appendItem(t: ImportThreadSummary, k: KnownSourceRow): NewItem {
  return {
    agentCli: t.agentCli,
    rootId: t.rootId,
    nativeId: t.nativeId,
    sourceKey: t.sourceKey,
    title: t.title || t.preview,
    cwd: t.cwd,
    snapshot: storedSnapshot(t.snapshot),
    target: k.target,
    bytes: t.bytes,
    continues: { itemId: k.id, threadId: k.thread_id ?? "", cursor: k.cursor, bytesDone: k.bytes_done },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkedId(id: string): string {
  if (!UUID.test(id)) throw new InvalidError("Import not found");

  return id.toLowerCase();
}
