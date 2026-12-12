import { create, equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { QueryCache } from "./shared-query.ts";

type Change = NonNullable<ui.OverviewUpdate["change"]["case"]>;

// Only a hint to suppress duplicate invalidations. A miss revalidates the next nonzero revision.
const ARCHIVED_PR_REVISIONS = 128;

type ManagedKey = (key: string) => boolean;

/** Shared reads (by request name) that an overview update makes stale. Keys are `Method` or `Method:scope`. */
const STALE: Partial<Record<Change, readonly string[]>> = {
  savedRepliesChanged: ["ListSavedReplies"],
  workerRecordsChanged: ["ListWorkerRecords"],
  // Names, presence and sharing decide which linked workers can be edited.
  computer: ["ListWorkerRecords", "GetComputers", "GetThreadPanel"],
  computerRemoved: ["ListWorkerRecords", "GetComputers", "GetThreadPanel"],
  sharedConfig: ["GetComputers", "GetThreadPanel"],
  agentEnvironmentChanged: ["GetAgentEnvironment", "GetWorkerEnvironment", "ListMentionCatalog", "GetThreadPanel"],
  workerRemoved: ["GetAgentEnvironment", "GetThreadPanel"],
  providerInstancesChanged: ["ListProviderInstances", "GetBotProviderInstances"],
  enrollment: ["GetWorkerSetup"],
  mobileDevice: ["GetMobileDevices"],
  mobilePairing: ["GetMobileDevices"],
  schedule: ["ListSchedules", "GetThreadPanel"],
  // A worker's new model list: settings that show catalogs read once; pickers apply the pushed list.
  models: ["ListModels"],
  connectorsChanged: ["ListConnectors", "GetThreadPanel"],
  proxiesChanged: ["ListProxies"],
};

/** A key names one request (`Method`, `Method:scope`) or several joined by `+`; any of them matches. */
const named = (prefixes: readonly string[]) => (key: string) =>
  key.split("+").some((part) => prefixes.some((prefix) => part === prefix || part.startsWith(`${prefix}:`)));

/**
 * What a worker's report changes for shared reads: its environment status and presence. A broadcast that
 * repeats every worker unchanged changes nothing.
 */
const workerSignature = (worker: ui.Worker) =>
  `${worker.online}:${worker.configVersion}:${worker.appliedVersion}:${worker.version}`;

/** Applies overview updates to one session's shared reads. One instance per session. */
export class OverviewInvalidation {
  readonly #workers = new Map<string, string>();
  readonly #pullRequests = new Map<string, { nodeId: string; revision: bigint }>();
  readonly #archived = new Set<string>();
  readonly #computers = new Map<string, ui.LinkedComputer>();

  constructor(
    private readonly queries: QueryCache,
    private readonly managed: ManagedKey = () => false,
    private readonly onInvalidate?: (prefixes?: readonly string[]) => void,
  ) {}

  #invalidate(prefixes?: readonly string[]): void {
    const match = prefixes ? named(prefixes) : () => true;
    this.queries.invalidate((key) => !this.managed(key) && match(key));
    this.onInvalidate?.(prefixes);
  }

  #rememberRevision(thread: ui.Thread): void {
    this.#archived.delete(thread.id);

    if (thread.deletedAt || !thread.pullRequestRevision) {
      this.#pullRequests.delete(thread.id);

      return;
    }

    this.#pullRequests.set(thread.id, { nodeId: thread.nodeId, revision: thread.pullRequestRevision });

    if (thread.status !== "archived") return;
    this.#archived.add(thread.id);

    if (this.#archived.size > ARCHIVED_PR_REVISIONS) {
      const oldest = this.#archived.values().next().value!;
      this.#archived.delete(oldest);
      this.#pullRequests.delete(oldest);
    }
  }

  apply(update: ui.OverviewUpdate, resetPrivate = true): void {
    const change = update.change;

    if (change.case === "computer") {
      // Mirror commits and heartbeats repeat presence. Freshness alone does not change settings.
      const current = { ...change.value, lastSeenMs: 0n };
      const previous = this.#computers.get(current.nodeId);
      this.#computers.set(current.nodeId, current);

      if (previous && equals(ui.LinkedComputerSchema, previous, current)) return;
    }

    if (change.case === "computerRemoved") this.#computers.delete(change.value);

    if (change.case === "computerRemoved" || change.case === "computerSnapshot") {
      const nodeId = change.case === "computerRemoved" ? change.value : change.value.nodeId;

      for (const [id, entry] of this.#pullRequests) {
        if (entry.nodeId !== nodeId) continue;
        this.#pullRequests.delete(id);
        this.#archived.delete(id);
      }

      if (change.case === "computerSnapshot") for (const thread of change.value.threads) this.#rememberRevision(thread);
    }

    if (change.case === "thread") {
      const thread = change.value;
      const saved = this.queries.snapshot<ui.ListSavedRepliesResponse | null>("ListSavedReplies");

      // The list also projects the title, archive state and newer answers. An initial read
      // can race the first thread update before we know which replies belong to this list.
      if (!thread.nodeId && (saved.loading || saved.data?.replies.some((reply) => reply.threadId === thread.id))) {
        if (thread.deletedAt) this.queries.forget("ListSavedReplies");
        else this.queries.invalidate("ListSavedReplies");
      }

      const previous = this.#pullRequests.get(thread.id)?.revision;
      this.#rememberRevision(thread);

      // Revision zero is the normal projection for a thread without PR links. A first event for it is not a PR
      // change, and a full overview seeds known revisions before live events arrive.
      if ((previous ?? 0n) !== thread.pullRequestRevision) {
        // The thread projection carries only its newest PR. Keep this conservative so an older linked PR whose
        // metadata changed remains fresh too; the list read is still scoped to the changed thread.
        this.#invalidate([`ListThreadPullRequests:${thread.id}`, "GetPullRequest"]);
      }
    }

    if (resetPrivate && ["computerRemoved", "computerSnapshot", "mobileSnapshot"].includes(change.case ?? ""))
      this.queries.forget((key) => !this.managed(key) && named(["GetPullRequest", "ListThreadPullRequests"])(key));

    if (change.case === "linkedReadCompleted") {
      this.#invalidate([change.value]);

      return;
    }

    if (change.case === "worker") {
      const signature = workerSignature(change.value);
      const previous = this.#workers.get(change.value.id);
      this.#workers.set(change.value.id, signature);

      if (previous !== undefined && previous !== signature) this.#invalidate(["GetAgentEnvironment", "GetThreadPanel"]);

      return;
    }

    if (change.case === "proxyAccounts") {
      this.#proxyAccounts(change.value);

      return;
    }

    if (change.case === "workerRemoved") this.#workers.delete(change.value);
    const stale = change.case ? STALE[change.case] : undefined;

    if (stale) this.#invalidate(stale);
  }

  /** One proxy's upstream accounts, applied to the loaded proxy list in place: no read of the whole list. */
  #proxyAccounts(accounts: ui.ProxyAccounts): void {
    const list = this.queries.snapshot<ui.ListProxiesResponse>("ListProxies").data;

    if (!list?.proxies.some((p) => p.id === accounts.proxyId)) return;
    this.queries.set<ui.ListProxiesResponse>("ListProxies", (current) =>
      create(ui.ListProxiesResponseSchema, {
        proxies: (current?.proxies ?? []).map((p) =>
          p.id === accounts.proxyId ? create(ui.ProxySchema, { ...p, accounts }) : p,
        ),
      }),
    );
  }

  /** A full overview arrived. Seed revisions before live events; after a gap every shared read is stale once. */
  synced(workers: readonly ui.Worker[], threads: Iterable<ui.Thread>, gap: boolean): void {
    this.#workers.clear();
    this.#pullRequests.clear();
    this.#archived.clear();
    this.#computers.clear();

    for (const worker of workers) this.#workers.set(worker.id, workerSignature(worker));

    for (const thread of threads) this.#rememberRevision(thread);

    if (gap) this.#invalidate();
    else this.queries.invalidate("ListSavedReplies");
  }
}
