import { boatAutoImage } from "@canopy/domain/pool-editor";
import { checkPoolNetwork, poolNetwork } from "./connection.ts";
import { SqlClient } from "effect/sql";
import { Provider, type ui } from "@canopy/contracts";
import { InvalidError } from "../errors.ts";
import type { PoolNetworkError } from "./network-error.ts";
import type { BoatSetupError } from "./drivers/boat-base.ts";
import type { GitReadError } from "./git-wire.ts";
import type { GatewayCore } from "../core/core.ts";
import { coreWorkers } from "../core/core-providers.ts";
import { preparePoolWorkspace } from "../workspace-copy/pool.ts";
import { grantActive, taskChanged } from "./automation.ts";
import { poolActivity } from "./activity.ts";
import { recoverPoolWork } from "./recovery.ts";
import { researchReservation, supportsResearch } from "./research.ts";
import { checkProfile, wake } from "./dispatch.ts";
import { LaunchRejected, type PoolDriver, type PoolTemplate } from "./driver.ts";
import { PoolStore, type Lease } from "./store.ts";

const stopPending = "The provider hasn’t confirmed the stop. Canopy will retry.";
const deletePending = "The provider hasn’t confirmed deletion. Canopy will retry.";
const limitReached = "The runtime limit was reached. Resume to continue.";
const day = 86_400_000;
const interrupted = "The worker didn’t finish setup. Check the template and gateway connection, then try again.";
const unreturned = "Canopy couldn’t return all changes. Resume the worker and move the thread before deleting it.";

export class PoolLifecycle {
  constructor(
    readonly core: GatewayCore,
    readonly store: PoolStore,
    readonly t: PoolTemplate,
    readonly driver: PoolDriver,
    readonly hostOnline = true,
  ) {}

  private async network(signal: AbortSignal) {
    // Boat's prepared systemd service can verify a preserved relay before issuing a key.
    if (!this.t.tailscale || (this.t.driver === "boat" && this.t.image === boatAutoImage)) return;

    return poolNetwork(this.store, this.t, signal);
  }

  async step(row: Lease, signal: AbortSignal) {
    signal.throwIfAborted();
    const { store, t, driver } = this;
    const policy = await store.policy(t);
    const expired = Number(row.expires_ms) <= store.now();

    if (["creating", "enrolling", "copying"].includes(row.state) && !(await grantActive(store, t, policy, row)))
      return store.move(row, "deleting", { error: taskChanged(row).message });

    switch (row.state) {
      case "creating":
      case "warming": {
        if (expired || (!policy.enabled && !row.trial_request_id))
          return store.move(row, "deleting", { error: interrupted });
        const { reservation } = driver;

        // A crash after recording intent may have lost the response to a paid POST.
        // Reconcile and remove the allocation without ever issuing a second POST.
        if (reservation?.durable && reservation.pending(row.resource))
          return store.move(row, "deleting", { error: interrupted });

        if (!row.resource || row.resource === reservation?.initial) {
          await checkPoolNetwork(store, t, signal);
          signal.throwIfAborted();
        }

        if (reservation && (!row.resource || row.resource === reservation.initial)) {
          const pending = await reservation.reserve(row.id);
          signal.throwIfAborted();
          row = await store.move(row, row.state, { resource: pending });
        }

        let resource = row.resource;

        if (!resource || reservation?.pending(resource)) {
          try {
            resource = await driver.create(row.id, row.resource);
          } catch (error) {
            if (reservation?.durable && error instanceof LaunchRejected)
              return store.move(row, "deleting", {
                resource: reservation.initial,
                error: "The provider declined the request. Check the pool settings, permissions and capacity.",
              });
            throw error;
          }

          if (reservation?.durable) row = await store.move(row, row.state, { resource });
        }

        signal.throwIfAborted();

        if (!row.trial_request_id) {
          if (!row.request_id) return store.move(row, "warm", { resource });
          await store.checkSource(row.project_id!, row.source_workspace_id!);
        }

        await checkProfile(store, t);

        const token = await store.actions.transaction(async () => {
          if (!(await grantActive(store, t, await store.policy(t), row))) throw taskChanged(row);
          const invite = await this.core.workers.create(t.name + " · " + row.id.slice(-8));
          await store.move(row, "enrolling", { resource, enrollment: invite.enrollment!.id });

          return invite.token;
        });

        signal.throwIfAborted();
        await driver.enroll(resource, token, await this.network(signal));

        return;
      }

      case "warm":
        if (expired || !policy.enabled || ["missing", "stopped"].includes(await driver.inspect(row.resource)))
          return store.move(row, "deleting");

        return;
      case "enrolling":
      case "copying":
        if (expired || (!policy.enabled && !row.trial_request_id))
          return store.move(row, "deleting", { error: interrupted });

        if (row.worker_id && !this.core.online.has(row.worker_id)) await driver.reconnect?.(row.resource);

        return this.prepare(row, signal);
      case "ready":
        return this.idle(row, policy, expired);
      case "recovering": {
        const safe = await recoverPoolWork(this.core, row.worker_id!, row.source_workspace_id!, signal);
        signal.throwIfAborted();

        return store.actions.transaction(async () => {
          const activity = await poolActivity(this.core, row.worker_id!);

          if (activity.busy) return store.move(row, "ready");

          if (safe && !activity.hasThreads) return store.move(row, "deleting");

          return store.move(row, "stopping", { error: unreturned });
        });
      }

      case "stopping":
        await driver.stop(row.resource);

        return store.actions.transaction(() =>
          store.move(row, "stopped", {
            error: row.error === stopPending ? "" : row.error,
            expires: store.now() + policy.retentionDays * day,
          }),
        );
      case "stopped":
        return this.stopped(row, policy, expired);
      case "starting":
        await driver.start(row.resource, await this.network(signal));
        await this.readyWorker(row, signal);
        signal.throwIfAborted();

        if (row.retire_on_start) {
          const retired = await store.actions.transaction(async () => {
            if ((await poolActivity(this.core, row.worker_id!)).busy) return false;
            await store.move(row, "recovering");

            return true;
          });

          if (retired) return;
        }

        await store.move(row, "ready");
        await this.pump(row.worker_id!);

        return;
      case "deleting":
        return this.remove(row);
      default:
        return;
    }
  }

  private async prepare(row: Lease, signal: AbortSignal) {
    const { store, core } = this;
    const research = await researchReservation(store, row);
    const workerId = await this.readyWorker(row, signal, !!research);

    // A verified test worker never enters a state that can receive a project or a turn.
    if (row.trial_request_id) return store.move(row, "deleting");

    if (
      research &&
      !supportsResearch(core.link.connections.get(workerId)?.hello.capabilities ?? [], Boolean(research.files))
    )
      return store.move(row, "deleting", {
        error: "Update the pool worker and enable Full access to run the evaluator.",
      });

    if (row.state === "enrolling") row = await store.move(row, "copying");
    const projectId = row.project_id!;
    const sourceWorkspaceId = row.source_workspace_id!;
    await store.checkSource(projectId, sourceWorkspaceId);

    if (!(await grantActive(store, this.t, await store.policy(this.t), row))) throw taskChanged(row);

    const workspace = await preparePoolWorkspace(core, {
      workerId,
      sourceWorkspaceId,
      projectId,
      id: row.id,
      includeChanges: Boolean(row.include_changes),
      revision: row.revision,
      gitHead: row.git_head,
      signal,
    });

    signal.throwIfAborted();

    if (!(await grantActive(store, this.t, await store.policy(this.t), row))) throw taskChanged(row);

    if (this.t.runSetup) {
      if (!this.driver.setup) throw new InvalidError("This worker cannot prepare dependencies.");

      try {
        await this.driver.setup(row.resource);
      } catch {
        return store.move(row, "deleting", {
          error: "Project setup failed. Check the setup script in the worker image.",
        });
      }

      signal.throwIfAborted();
    }

    if (store.now() >= Number(row.expires_ms))
      return store.move(row, "deleting", { error: "Worker setup exceeded the runtime limit." });

    return store.actions.transaction(async () => {
      if (!(await grantActive(store, this.t, await store.policy(this.t), row)))
        return store.move(row, "deleting", { error: taskChanged(row).message });

      return store.move(row, "ready", { workspace });
    });
  }

  private async readyWorker(row: Lease, signal: AbortSignal, evaluator = false) {
    const harness = this.t.provider === "claude" ? Provider.CLAUDE : Provider.CODEX;
    const deadline = Math.min(Number(row.expires_ms), this.store.now() + 120000);

    while (this.store.now() < deadline) {
      signal.throwIfAborted();
      const current = await this.store.get(row.id);

      if (current.state !== row.state) break;
      const id = current.worker_id;

      if (id && this.core.online.has(id)) {
        const worker = (await coreWorkers(this.core)).find((w) => w.id === id);

        if (
          worker?.appliedVersion &&
          worker.appliedVersion === worker.configVersion &&
          (evaluator
            ? this.core.link.connections.get(id)?.isOpen
            : worker.profiles.some((p) => p.id === this.t.profileId && p.available && p.providers.includes(harness)))
        )
          return id;
      }

      await Bun.sleep(750);
    }

    throw new InvalidError(interrupted);
  }

  private async pump(id: string) {
    const { store } = this;

    const threads = await store.actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<{ id: string }>`
      SELECT DISTINCT t.id FROM threads t JOIN turns r ON t.id=r.thread_id
      WHERE t.worker_id=${id} AND t.owner_user_id=${store.owner} AND r.status='queued'`,
      ),
    );

    for (const thread of threads) await this.core.pump(thread.id);
  }

  private async idle(row: Lease, p: ui.WorkerPoolPolicy, expired: boolean) {
    const { core, store, driver } = this;
    const worker = row.worker_id!;

    // A provider lookup or a busy worker must not postpone a hard deadline.
    if (expired) return store.move(row, "stopping", { error: limitReached });

    if (!core.online.has(worker)) {
      const status = await driver.inspect(row.resource);

      if (status === "missing") {
        await this.archive(row);

        return store.actions.transaction(() =>
          store.move(row, "missing", {
            error: "The provider no longer has this worker.",
            ...(driver.reservation?.durable && { resource: "" }),
          }),
        );
      }

      if (status === "stopped")
        return store.move(row, "stopping", {
          error: "The provider stopped this worker. Resume to continue.",
        });

      if (status === "running") await driver.reconnect?.(row.resource);
    }

    return store.actions.transaction(async () => {
      const activity = await poolActivity(core, worker);
      const idle = store.now() - Math.max(activity.lastActiveMs, Number(row.updated_ms)) >= p.idleMinutes * 60_000;

      if (activity.busy || !idle) return;

      if (p.lifecycle !== "ephemeral" || !p.enabled) return store.move(row, "stopping");

      return store.move(row, "recovering");
    });
  }

  private async stopped(row: Lease, p: ui.WorkerPoolPolicy, expired: boolean) {
    const { store, core, t } = this;

    if (!this.hostOnline || !p.enabled || !row.worker_id) return;
    const activity = await poolActivity(core, row.worker_id);

    if (activity.needsWake && !row.error) return store.actions.transaction(() => wake(store, t, row));

    if (expired && !activity.busy && !row.error) return store.actions.transaction(() => wake(store, t, row, true));

    return;
  }

  private async archive(row: Lease) {
    if (row.enrollment_id && !row.worker_id) {
      await this.store.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE worker_enrollments
        SET revoked_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
        WHERE id=${row.enrollment_id} AND owner_user_id=${this.store.owner} AND used_at IS NULL AND revoked_at IS NULL`,
        ),
      );
    }

    if (row.worker_id && !(await this.store.archived(row.worker_id)))
      await this.core.workers.manage(row.worker_id, "archive");
  }

  private async remove(row: Lease) {
    await this.archive(row);
    await this.driver.cleanupPreparation?.(row.id);
    // A timed-out create can materialize after the first lookup. Keep the reservation until
    // the provider has had time to finish and a second cleanup sweep confirms absence.
    const { reservation } = this.driver;

    if (row.resource !== reservation?.initial) {
      const uncertain =
        (!row.resource || reservation?.pending(row.resource)) && this.store.now() - Number(row.updated_ms) < 180000;

      if (reservation?.durable && reservation.pending(row.resource)) {
        const found = await reservation.resolve?.(row.resource);

        if (found) row = await this.store.move(row, "deleting", { resource: found, error: row.error });
        else if (uncertain) return;
      } else if (uncertain && (await this.driver.inspect(row.resource || row.id)) === "missing") return;
      await this.driver.destroy(row.resource || row.id);
    }

    const error = row.error === deletePending ? "" : row.error;

    return this.store.actions.transaction(() =>
      this.store.move(row, error ? "failed" : "deleted", {
        error,
        expires: 0,
        // A confirmed removal no longer needs the encrypted transport keys.
        ...(reservation?.durable && { resource: "" }),
      }),
    );
  }

  async failed(previous: Lease, failure?: GitReadError | BoatSetupError | PoolNetworkError) {
    const row = await this.store.get(previous.id);

    // Only the two provisioning steps below can advance before a fallible side effect.
    // A concurrent cancellation or stop owns its own outcome.
    if (
      row.state !== previous.state &&
      !(previous.state === "creating" && row.state === "enrolling") &&
      !(previous.state === "enrolling" && row.state === "copying")
    )
      return;

    switch (row.state) {
      case "creating":
      case "enrolling":
      case "warming":
        return this.store.move(row, "deleting", { error: failure?.message ?? interrupted });
      case "copying":
        return this.store.move(row, "deleting", {
          error: row.git_head
            ? (failure?.message ??
              "Clone failed. Check the repository size and worker version, then review the commit again.")
            : "Transfer failed. Check the source worker and review the project again.",
        });
      case "recovering":
        return this.store.move(row, "stopping", { error: unreturned });
      case "starting":
        return this.store.move(row, "stopping", {
          error: failure?.message ?? "Couldn’t reconnect. Check the worker and try resuming again.",
        });
      case "stopping":
        return this.store.move(row, row.state, {
          error: row.error || stopPending,
        });
      case "deleting":
        if (!row.error)
          return this.store.move(row, row.state, {
            error: deletePending,
          });
    }

    return;
  }
}
