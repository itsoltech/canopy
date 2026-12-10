import { saveProviderUsage, providerUsageRows, quotaWaitsDue } from "../store/provider-usage.ts";
import { canonicalTime, timestampText, messageTimestamp } from "../sql-values.ts";
import { create, fromJson } from "@bufbuild/protobuf";
import {
  CodexQuotaObservationSchema,
  Provider,
  ProviderUsageSnapshotSchema,
  ui,
  type ProviderUsageReport,
} from "@canopy/contracts";
import { sanitizeProviderUsage } from "@canopy/domain/provider-usage";
import { harnessOf } from "@canopy/domain/harnesses";
import type { GatewayCore } from "./core.ts";
import { coreState, describeError } from "./core-context.ts";
import { coreWorkers } from "./core-providers.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreLog } from "./core-broadcast.ts";

/**
 * Persist only typed limit data. Harness rate limits describe a signed-in plan; through a proxy or endpoint the
 * account is unknown, so those instances never store or show them, even if an older worker reports them
 * (docs/provider-accounts.md). Reads and writes enforce the same owner, current configuration and connection.
 */
export class ProviderUsage {
  #timer: ReturnType<typeof setInterval> | undefined;
  #pumping: Promise<void> | undefined;

  constructor(readonly core: GatewayCore) {}

  now() {
    return this.core[coreState].options.quotaClock?.() ?? Date.now();
  }

  start() {
    this.#timer ??= setInterval(() => {
      this.#pumping ??= this.pumpDue()
        .catch((cause: unknown) => coreLog(this.core, `quota queue check failed: ${describeError(cause)}`))
        .finally(() => {
          this.#pumping = undefined;
        });
    }, 15_000);
    this.#timer.unref();
  }

  async stop() {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#pumping;
  }

  /** Deadlines survive a restart. Admission rechecks the current profile under the thread lock. */
  async pumpDue() {
    const { actions, options } = this.core[coreState];
    const now = canonicalTime(new Date(this.now()));

    const rows = await actions.run(quotaWaitsDue(options.userId, now));

    for (const row of rows) if (this.core.online.has(row.worker_id)) await this.core.pump(row.id);
  }

  async read() {
    const owner = this.core[coreState].options.userId;

    const rows = await this.core[coreState].actions.run(providerUsageRows(owner));

    return new Map(
      rows.map((row) => {
        const snapshot = sanitizeProviderUsage(
          fromJson(ProviderUsageSnapshotSchema, row.snapshot, { ignoreUnknownFields: true }),
          row.provider,
        );

        const quota = snapshot.codexQuota;

        // Keep the verified account for sidebar grouping across links. Reset evidence must come from this link.
        const connected = row.connected_at && messageTimestamp(row.connected_at);

        if (row.provider !== Provider.CODEX) snapshot.codexQuota = undefined;
        else if (
          !quota?.observedAt ||
          !row.link_epoch ||
          !connected ||
          quota.observedAt.seconds < connected.seconds ||
          (quota.observedAt.seconds === connected.seconds && quota.observedAt.nanos <= connected.nanos)
        )
          snapshot.codexQuota = quota
            ? create(CodexQuotaObservationSchema, { accountKey: quota.accountKey })
            : undefined;
        else quota.linkEpoch = BigInt(row.link_epoch);

        return [`${row.worker_id}/${row.provider}/${row.profile_id}`, snapshot];
      }),
    );
  }

  async decorate(instances: ui.ProviderInstance[]) {
    const usage = await this.read();

    for (const instance of instances)
      for (const worker of instance.workers)
        worker.usage =
          worker.enabled && worker.synced
            ? usage.get(`${worker.workerId}/${instance.harness}/${instance.id}`)
            : undefined;

    return instances;
  }

  async report(connection: WorkerConnection, report: ProviderUsageReport) {
    const harness = harnessOf(report.provider);

    if (
      !report.snapshot ||
      (harness !== "claude" && harness !== "codex" && harness !== "antigravity") ||
      !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(report.profileId) ||
      !/^[a-f0-9]{64}$/.test(report.accountKey) ||
      this.core.link.connections.get(connection.workerId) !== connection
    )
      return;
    const snapshot = sanitizeProviderUsage(report.snapshot, report.provider);

    if (!snapshot.observedAt) return;
    const { workerId } = connection;
    const owner = this.core[coreState].options.userId;
    const now = this.now();
    const wakeAt = canonicalTime(new Date(now));
    const observed = timestampText(snapshot.observedAt);

    const saved = await this.core[coreState].actions.run(
      saveProviderUsage(workerId, owner, harness, report, snapshot, now, wakeAt, observed),
    );

    if (!saved.length) return;
    const worker = (await coreWorkers(this.core)).find((w) => w.id === workerId);

    if (worker)
      this.core.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "worker", value: worker } }));
  }
}
