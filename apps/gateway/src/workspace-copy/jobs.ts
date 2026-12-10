import { afterDatabaseCommit, detachDatabaseScope } from "../database-runner.ts";
import { moduleDisabledMessage, ownerModuleEnabled } from "../store/module-access.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { splitId } from "@canopy/domain/computers";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { z } from "zod";
import type { GatewayCore } from "../core/core.ts";
import { coreLog } from "../core/core-broadcast.ts";
import { coreState, describeError, InvalidError, UnavailableError } from "../core/core-context.ts";
import { coreWorkers } from "../core/core-providers.ts";
import { queryFamily } from "../diagnostics/query-context.ts";
import { peerOf } from "../api/routed-home.ts";
import { Invalid, NotFound } from "../store/index.ts";
import { unwrap } from "../api/ui-errors.ts";
import { copyAttempt, type CopySelection } from "./attempt.ts";
import { AttemptReporter } from "./jobs-progress.ts";
import { CopyJobStore, jobMessage, OPEN_STATUSES, type JobRow } from "./jobs-store.ts";
import { ownedCopyWorkspace, pathHash } from "./source.ts";
import { targetCall } from "./routes.ts";

/** Background copies running at once; more wait as queued. Each one holds at most COPY_LANES frames. */
const RUNNING = 3;
const TICK_MS = 10_000;

/** Attempts in a row without progress before a copy fails; progress resets the count. */
const ATTEMPTS = 3;
const BACKOFF_MS = [1_000, 3_000, 5_000];
const OPEN: ReadonlySet<string> = new Set(OPEN_STATUSES);

/** One run of a job; the object itself identifies the run that owns the job's entry in `#running`. */
interface Running {
  stop: AbortController;
  reason?: "cancel" | "shutdown";
  /** Settles once the client's first steps are done or refused; a resumed run has none. */
  ready: Promise<void>;
  done: Promise<void>;
}

/**
 * Durable background copies (docs/workspace-copy.md, "Kopiowanie w tle"). The row holds the selection as path
 * hashes; each attempt reads a fresh file list, resumes the target's staging directory and sends only what is
 * missing. Closing a client never stops a copy; a restart of the gateway or a worker continues it.
 */
export class WorkspaceCopyJobs {
  readonly store: CopyJobStore;
  readonly #core: GatewayCore;
  readonly #running = new Map<string, Running>();
  /** Client starts until their run is claimed or queued; another start joins one, `tick()` leaves its job alone. */
  readonly #starting = new Map<string, Promise<void>>();
  /** The client's own file list for the first attempt; later attempts select by path hash. */
  readonly #fresh = new Map<string, CopySelection>();
  readonly #live = new Map<string, { row: JobRow; currentFile: string }>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #stopped = false;
  #ticks = 0;
  /** Runs before every frame a job writes; tests take a worker or the gateway away at an exact frame with it. */
  beforeWrite: (id: string, chunks: number) => Promise<void> | void = () => {};

  constructor(core: GatewayCore) {
    this.#core = core;
    this.store = new CopyJobStore(
      (use) =>
        core[coreState].actions.run(Effect.flatMap(SqlClient.SqlClient, use).pipe(queryFamily("worktrees.store"))),
      () => core[coreState].options.userId,
    );
  }

  start(): void {
    this.#stopped = false;
    this.#timer ??= setInterval(() => void detachDatabaseScope(() => this.tick()), TICK_MS);
    void detachDatabaseScope(() => this.tick());
  }

  /** Running copies stop where they are; the next start resumes them. */
  async stop(): Promise<void> {
    this.#stopped = true;

    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;

    this.#suspend();
    await Promise.allSettled([...this.#running.values()].map((r) => r.done));
  }

  /** Keep selections and staged files for a later attempt. */
  #suspend(): void {
    for (const running of this.#running.values()) {
      if (running.reason) continue;
      running.reason = "shutdown";
      running.stop.abort();
    }
  }

  /**
   * Starts a copy and returns once its selection is authorized and the destination prepared (or it is queued).
   * Repeated and parallel calls with one transfer key share its single run and get the same answer or error.
   */
  async startCopy(request: ui.CopyWorkspaceRequest): Promise<ui.WorkspaceCopyJob> {
    if (!z.uuid().safeParse(request.transferKey).success) throw new InvalidError("Invalid transfer identifier.");

    if (!request.ignoredSelection || request.paths.length)
      throw new InvalidError("Update this app to copy workspaces in the background.");
    const id = request.transferKey;
    let start = this.#starting.get(id);

    if (!start) {
      const own = this.#begin(request, request.ignoredSelection.paths).finally(() => {
        if (this.#starting.get(id) === own) this.#starting.delete(id);
      });

      this.#starting.set(id, own);
      start = own;
    }

    await start;

    return this.#message(await this.#row(id));
  }

  /** Creates the job and claims its run, or waits for the first steps of the run that already has it. */
  async #begin(request: ui.CopyWorkspaceRequest, ignoredPaths: string[]): Promise<void> {
    const id = request.transferKey;

    const created =
      !(await this.store.get(id)) &&
      (await this.store.insert({
        id,
        sourceRef: request.sourceRef,
        targetRef: request.targetRef,
        projectRef: request.projectRef,
        parentPath: request.parentPath,
        name: request.name,
        targetName: request.targetName || (await this.#workerName(request.targetRef)),
        ignoredHashes: ignoredPaths.map(pathHash),
        secretHashes: request.confirmedSecrets.map(pathHash),
      }));

    if (!created) return this.#running.get(id)?.ready;
    this.#fresh.set(id, {
      manifestToken: request.manifestToken,
      ignoredPaths,
      confirmedSecrets: request.confirmedSecrets,
    });
    const row = await this.#row(id);

    if (this.#stopped || this.#running.size >= RUNNING) {
      this.#publish(row);

      return;
    }

    // The first steps run while the client waits: an unconfirmed secret or a taken directory is its error.
    return this.#claim(row, Promise.withResolvers<void>()).ready;
  }

  async list() {
    const rows = await this.store.list();

    return create(ui.ListWorkspaceCopyJobsResponseSchema, { jobs: rows.map((row) => this.#message(row)) });
  }

  async cancel(id: string): Promise<ui.WorkspaceCopyJob> {
    const row = await this.#row(id);
    const running = this.#running.get(id);

    if (running) {
      running.reason = "cancel";
      running.stop.abort();
      await running.done;
    } else if (await this.store.status(id, "cancelled", { from: [...OPEN_STATUSES, "failed"] })) {
      await this.#discardTarget(row);
      this.#publish(await this.#row(id));
    }

    return this.#message(await this.#row(id));
  }

  async retry(id: string): Promise<ui.WorkspaceCopyJob> {
    await this.#row(id);

    if (await this.store.status(id, "queued", { from: ["failed", "cancelled"] })) {
      this.#publish(await this.#row(id));
      afterDatabaseCommit(this.#core[coreState].options.runtime, () => {
        void this.tick();
      });
    }

    return this.#message(await this.#row(id));
  }

  async dismiss(id: string): Promise<void> {
    const row = await this.#row(id);

    if (!(await this.store.remove(row.id))) throw new InvalidError("Cancel the copy before dismissing it.");
    this.#core.hub.publishOverview(
      create(ui.OverviewUpdateSchema, { change: { case: "workspaceCopyJobRemoved", value: row.id } }),
    );
  }

  /** Starts open jobs up to the limit: after a restart, a worker's return and periodically. */
  async tick(queuedOnly = false): Promise<void> {
    if (this.#stopped) return;

    try {
      const { actions, options } = this.#core[coreState];

      if (!(await actions.run(ownerModuleEnabled(options.userId, "threads")))) {
        this.#suspend();

        return;
      }

      if (this.#ticks++ % 360 === 0) await this.store.prune();

      for (const row of await this.store.open(queuedOnly)) {
        if (this.#running.size >= RUNNING) break;

        // A client start claims its own run, so its first steps can still be refused to it.
        if (!this.#starting.has(row.id))
          afterDatabaseCommit(options.runtime, () => {
            this.#claim(row);
          });
      }
    } catch (cause) {
      coreLog(this.#core, `workspace copies not resumed: ${describeError(cause)}`);
    }
  }

  /** The only way a job starts running: a job that already runs keeps its run, whoever asks. */
  #claim(row: JobRow, ready?: PromiseWithResolvers<void>): Running {
    const current = this.#running.get(row.id);

    if (current) return current;

    const running: Running = {
      stop: new AbortController(),
      ready: ready?.promise ?? Promise.resolve(),
      done: Promise.resolve(),
    };

    this.#running.set(row.id, running);
    running.done = this.#run(row, running, ready)
      .catch((cause: unknown) => {
        ready?.reject(cause);
        coreLog(this.#core, `workspace copy ${row.id} stopped: ${describeError(cause)}`);
      })
      .finally(() => {
        ready?.resolve();

        // Only the run that owns the entry clears it and the job's state.
        if (this.#running.get(row.id) !== running) return;
        this.#running.delete(row.id);
        this.#live.delete(row.id);
        this.#fresh.delete(row.id);
        void detachDatabaseScope(() => this.tick(true));
      });

    return running;
  }

  async #run(row: JobRow, running: Running, ready?: PromiseWithResolvers<void>) {
    let failures = 0;
    // Only the client's own first attempt can be refused outright; later failures are the job's.
    let answered = false;

    for (;;) {
      if (!(await this.store.status(row.id, "copying", { from: [...OPEN_STATUSES] }))) return;
      const live = { row: await this.#row(row.id), currentFile: "" };
      this.#live.set(row.id, live);
      this.#publish(live.row);
      const before = { files: live.row.files, bytes: live.row.bytes };

      const reporter = new AttemptReporter(
        live,
        (job, file) => this.#publish(job, file),
        (id, progress) => this.store.progress(id, progress),
        ready,
      );

      try {
        const result = await copyAttempt(
          this.#core,
          {
            ...this.#ends(row),
            transferKey: row.id,
            parentPath: row.parent_path,
            name: row.name,
            selection: this.#selection(row),
          },
          running.stop.signal,
          reporter.report,
          { keepStaged: true, beforeWrite: (chunks) => this.beforeWrite(row.id, chunks) },
        );

        ready?.resolve();
        await reporter.flush(result);
        await this.store.status(row.id, "completed", { workspaceRef: result.workspaceRef });
        this.#publish(await this.#row(row.id));

        return;
      } catch (error) {
        await reporter.flush();

        if (running.reason === "cancel") return this.#cancelled(row);

        if (running.reason === "shutdown") return;

        // A linked home may have paused its own Threads module independently.
        if (
          error instanceof ConnectError &&
          error.code === Code.FailedPrecondition &&
          error.rawMessage === moduleDisabledMessage("threads")
        ) {
          await this.store.status(row.id, "waiting", {
            error: "Turn on Threads on both computers to continue copying.",
            from: [...OPEN_STATUSES],
          });
          this.#publish(await this.#row(row.id));

          return;
        }

        answered ||= reporter.started;

        if (ready && !answered) {
          await this.store.status(row.id, "failed", { error: copyMessage(error) });
          await this.store.remove(row.id);
          throw error;
        }

        this.#fresh.delete(row.id);
        // Only progress past what the job already showed counts; re-confirming staged files does not.
        failures = live.row.files > before.files || live.row.bytes > before.bytes ? 0 : failures + 1;

        if (!(await this.#reachable(row))) {
          await this.store.status(row.id, "waiting", {
            error: "Both workers must be online. The copy continues when they are.",
            from: [...OPEN_STATUSES],
          });
          this.#publish(await this.#row(row.id));

          return;
        }

        if (failures >= ATTEMPTS) {
          await this.store.status(row.id, "failed", { error: copyMessage(error), from: [...OPEN_STATUSES] });
          this.#publish(await this.#row(row.id));

          return;
        }

        // Cancellation interrupts backoff so the loop can observe the stop signal.
        await abortableSleep(BACKOFF_MS[failures] ?? 5_000, running.stop.signal).catch(() => {});

        if (running.reason === "cancel") return this.#cancelled(row);

        if (running.reason === "shutdown") return;
      }
    }
  }

  async #cancelled(row: JobRow) {
    await this.#discardTarget(row);
    await this.store.status(row.id, "cancelled", { from: [...OPEN_STATUSES, "failed"] });
    this.#publish(await this.#row(row.id));
  }

  /** Removes the target's staged files; an offline target removes them itself when its receipt expires. */
  async #discardTarget(row: JobRow) {
    const call = targetCall(this.#core, this.#ends(row), AbortSignal.timeout(15_000));
    await call({ action: { case: "cancel", value: row.id } }).catch(() => {});
  }

  #ends(row: JobRow) {
    return { sourceRef: row.source_ref, targetRef: row.target_ref, projectRef: row.project_ref };
  }

  #selection(row: JobRow): CopySelection {
    return (
      this.#fresh.get(row.id) ?? {
        ignoredHashes: new Set(row.ignored_hashes),
        secretHashes: new Set(row.secret_hashes),
      }
    );
  }

  /** Both ends answer: their workers are connected here, or their linked computers are. */
  async #reachable(row: JobRow) {
    const end = async (ref: string, worker: () => Promise<string>) => {
      const node = splitId(ref).node;

      if (node)
        return peerOf(this.#core, node).then(
          (id) => this.#core.computers?.canCall(id) ?? false,
          () => false,
        );

      // A missing worker is offline for the copy retry decision.
      return this.#core.link.connections.get(await worker().catch(() => ""))?.isOpen ?? false;
    };

    return (
      (await end(row.target_ref, async () => row.target_ref)) &&
      (await end(row.source_ref, async () => (await ownedCopyWorkspace(this.#core, row.source_ref)).workerId))
    );
  }

  async #workerName(workerId: string) {
    // The worker name is an optional display label.
    return (await coreWorkers(this.#core).catch(() => [])).find((w) => w.id === workerId)?.name ?? "";
  }

  async #row(id: string) {
    const row = await this.store.get(id);

    if (!row) throw new NotFound("copy not found");

    return row;
  }

  #message(row: JobRow) {
    const live = this.#live.get(row.id);

    return jobMessage(live && OPEN.has(row.status) ? live.row : row, live?.currentFile);
  }

  #publish(row: JobRow, currentFile = "") {
    this.#core.hub.publishOverview(
      create(ui.OverviewUpdateSchema, { change: { case: "workspaceCopyJob", value: jobMessage(row, currentFile) } }),
    );
  }
}

/** Only messages written for people reach the job; anything else gets a generic line. */
function copyMessage(cause: unknown) {
  const error = unwrap(cause);

  if (error instanceof ConnectError) return error.rawMessage;

  return error instanceof InvalidError ||
    error instanceof NotFound ||
    error instanceof Invalid ||
    error instanceof UnavailableError
    ? error.message
    : "Workspace copy failed. Retry the copy.";
}

function abortableSleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
