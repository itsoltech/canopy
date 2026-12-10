import { getContext, setContext } from "svelte";
import { ui } from "@canopy/contracts";
import { decode } from "#lib/shared/wire.ts";
import { ComputerAway, liveSource } from "#lib/shared/live-source.ts";
import { bodyJson, isJsonObject, isNumber, isString } from "#lib/shared/json.ts";
import { computerName } from "@canopy/domain/computer-presence";
import type { RecoverySnapshot, RecoveryStatus } from "@canopy/client-state/connection-recovery";
import {
  retainProjects,
  retainLinkedRows,
  forgetComputerProjects,
  replaceComputerProjects,
  replaceComputerRows,
  workersWithAvailability,
  projectAwayReason,
} from "@canopy/client-state/linked-snapshot";
import { projectChoices } from "@canopy/domain/projects";
import { latestThreadChoices } from "@canopy/domain/new-thread-choices";
import { isThreadSnoozed } from "@canopy/domain/thread-snooze";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import { receiveBffRead } from "#lib/shared/queries.svelte.ts";

/** live: stream open and in sync; reconnecting: dropped, retrying; unavailable: the gateway does not answer. */
export type OverviewConnection = RecoveryStatus;

/**
 * Workers, projects and the active thread index, kept live by the overview SSE stream.
 * Shared with pages through context (one subscription per tab). The BFF seeds its current materialized snapshot
 * on every connection, then pushes changes and completed shared reads on the same stream.
 */
export class OverviewState {
  #workers = $state.raw<ui.Worker[]>([]);
  projects = $state.raw<ui.Project[]>([]);
  projectChoices = $derived(projectChoices(this.projects));
  /** Active threads and Previous agents, plus archived rows observed live or fetched on demand. */
  threads = $state.raw<ReadonlyMap<string, ui.Thread>>(new Map());
  /** Latest own choice also survives archiving the thread and reopening the app. */
  lastUsedAgent = $state.raw<ui.Thread>();
  warmQuery = $state("");
  /** Linked computers by node id. Mirror-capable peers remain listed while offline. */
  computers = $state.raw<ReadonlyMap<string, ui.LinkedComputer>>(new Map());
  workers = $derived(workersWithAvailability(this.#workers, [...this.computers.values()]));
  /** This computer's own: settings, schedules and workspaces are configured per computer. */
  ownWorkers = $derived(this.workers.filter((w) => !w.nodeId));
  ownProjects = $derived(this.projects.filter((p) => !p.nodeId));
  #deleted = new Set<string>();
  connection = $state<OverviewConnection>("reconnecting");
  recovery = $state.raw<RecoverySnapshot>({ status: "reconnecting", retrying: false, retryAt: undefined });
  /** A planned local gateway update or restart, shown while its thread streams reconnect. */
  gatewayDeparture = $state.raw<ui.GatewayDeparture>();
  /**
   * Domains the open stream pushes completely (`OverviewUpdate.feeds`): their readers stop polling. Empty while
   * the stream is down or the gateway is older.
   */
  pushed = $state.raw<ReadonlySet<string>>(new Set());
  /**
   * Grows with the first sync and every reload after a gap in the stream: state kept elsewhere (settings,
   * schedules, shared reads) reloads too. A background linked read that settles is not a gap.
   */
  resyncs = $state(0);
  #refreshing = false;
  #revision: number | undefined;
  #listeners = new Set<(update: ui.OverviewUpdate) => void>();
  #selection = { heads: "", active: "" };
  /** The open stream and the selection it last confirmed. */
  #stream: { readonly id: string; sent: string } | undefined;
  #selecting = false;

  constructor(initial: ui.GetOverviewResponse | undefined, threads: readonly ui.Thread[] = []) {
    if (initial) this.#replace(initial, threads);
  }

  worker(id: string): ui.Worker | undefined {
    return this.workers.find((w) => w.id === id);
  }

  project(id: string): ui.Project | undefined {
    return this.projects.find((p) => p.id === id);
  }

  projectChoice(id: string) {
    return this.projectChoices.find((project) => project.projectIds.includes(id));
  }

  get agentChoiceThreads(): readonly ui.Thread[] {
    const seed = this.lastUsedAgent;
    const threads = [...this.threads.values()];

    return seed && !this.threads.has(seed.id) && !this.#deleted.has(seed.id) ? [...threads, seed] : threads;
  }

  projectAway(project: ui.Project) {
    return projectAwayReason(project, this.workers, [...this.computers.values()]);
  }

  computer(nodeId: string): ui.LinkedComputer | undefined {
    return nodeId ? this.computers.get(nodeId) : undefined;
  }

  /** The name of the linked computer something lives on; undefined for this computer's own. */
  machine(nodeId: string): string | undefined {
    return nodeId ? computerName(this.computer(nodeId)) : undefined;
  }

  /** Cache just the archive pages the user loaded; keep newer stream values over an HTTP snapshot. */
  remember(threads: readonly ui.Thread[], before: ReadonlyMap<string, ui.Thread>): void {
    if (!threads.length) return;
    const next = new Map(this.threads);

    for (const thread of threads) {
      if (this.#deleted.has(thread.id) || thread.deletedAt || this.threads.get(thread.id) !== before.get(thread.id))
        continue;
      next.set(thread.id, thread);
    }

    this.threads = next;
  }

  /** A loaded archive row follows lifecycle events immediately, before the next paged refresh. */
  liveThread(thread: ui.Thread): ui.Thread | undefined {
    return this.#deleted.has(thread.id) ? undefined : (this.threads.get(thread.id) ?? thread);
  }

  threadSnoozed(id: string): boolean {
    const thread = this.threads.get(id);

    return thread !== undefined && isThreadSnoozed(thread, (parent) => this.threads.get(parent));
  }

  /** Other changes of the stream (settings, schedules) for whoever keeps that state; returns the unsubscribe. */
  subscribe(listener: (update: ui.OverviewUpdate) => void): () => void {
    this.#listeners.add(listener);

    return () => this.#listeners.delete(listener);
  }

  apply(update: ui.OverviewUpdate): void {
    const change = update.change;

    if (change.case === "gatewayDeparture" && !change.value.nodeId) this.gatewayDeparture = change.value;

    if (change.case === "mobileSnapshot" && change.value.overview) {
      this.#replace(change.value.overview, change.value.threads);
    }

    for (const listener of this.#listeners) listener(update);

    const seedChanged =
      change.case === "thread" &&
      change.value.id === this.lastUsedAgent?.id &&
      (change.value.deletedAt ||
        change.value.lastUserTurnChoices?.turnId !== this.lastUsedAgent.lastUserTurnChoices?.turnId);

    const seedComputerChanged =
      this.lastUsedAgent?.nodeId &&
      ((change.case === "computerRemoved" && change.value === this.lastUsedAgent.nodeId) ||
        (change.case === "computerSnapshot" && change.value.nodeId === this.lastUsedAgent.nodeId));

    if (change.case === "feeds") this.pushed = new Set(change.value.pushed);

    if (
      (seedChanged ||
        seedComputerChanged ||
        (change.case === "linkedReadCompleted" && ["GetOverview", "ListThreads"].includes(change.value))) &&
      !this.#refreshing
    ) {
      this.#refreshing = true;
      void this.resync(AbortSignal.timeout(12_000), false)
        .catch(() => {})
        .finally(() => {
          this.#refreshing = false;
        });
    }

    if (change.case === "computerSnapshot") {
      const { nodeId, overview, threads } = change.value;
      this.lastUsedAgent = latestThreadChoices([
        ...(this.lastUsedAgent && this.lastUsedAgent.nodeId !== nodeId ? [this.lastUsedAgent] : []),
        ...(overview?.lastUsedAgent ? [overview.lastUsedAgent] : []),
      ]);

      const visible = new Set(threads.map((t) => t.id));

      for (const thread of this.threads.values()) {
        if (thread.nodeId === nodeId && thread.status !== "archived" && !visible.has(thread.id))
          this.#deleted.add(thread.id);
      }

      this.#workers = replaceComputerRows(this.#workers, overview?.workers ?? [], nodeId);
      this.projects = replaceComputerProjects(this.projects, overview?.projects ?? [], nodeId);
      this.threads = new Map([...this.threads].filter(([, thread]) => thread.nodeId !== nodeId));
      const next = new Map(this.threads);

      for (const thread of threads)
        if (!thread.deletedAt) {
          this.#deleted.delete(thread.id);
          next.set(thread.id, thread);
        }

      if (overview?.lastUsedAgent) this.#deleted.delete(overview.lastUsedAgent.id);
      this.threads = next;
    }

    if (change.case === "worker") this.#workers = upsert(this.#workers, change.value, (w) => w.id);

    if (change.case === "workerRemoved") this.#workers = this.#workers.filter((w) => w.id !== change.value);

    if (change.case === "project")
      this.projects = change.value.archivedAt
        ? this.projects.filter((p) => p.id !== change.value.id)
        : upsert(this.projects, change.value, (p) => p.id);

    if (change.case === "computer") {
      this.computers = new Map(this.computers).set(change.value.nodeId, change.value);
    }

    if (change.case === "computerRemoved") {
      const next = new Map(this.computers);
      next.delete(change.value);
      this.computers = next;
      this.#forget(change.value);
    }

    if (change.case === "thread") {
      const next = new Map(this.threads);

      if (change.value.deletedAt) {
        webDrafts.removeThread(change.value.id);
        this.#deleted.add(change.value.id);
        next.delete(change.value.id);
      } else {
        this.#deleted.delete(change.value.id);
        next.set(change.value.id, change.value);
      }

      this.threads = next;
    }
  }

  /** An authoritative home snapshot or unlink replaces that home's rows. */
  #forget(nodeId: string): void {
    if (this.lastUsedAgent?.nodeId === nodeId) this.lastUsedAgent = undefined;
    this.#workers = this.#workers.filter((w) => w.nodeId !== nodeId);
    this.projects = forgetComputerProjects(this.projects, nodeId);
    this.threads = new Map([...this.threads].filter(([, t]) => t.nodeId !== nodeId));
  }

  #replace(overview: ui.GetOverviewResponse, threads: readonly ui.Thread[]): void {
    this.lastUsedAgent = overview.lastUsedAgent;
    this.computers = new Map(overview.computers.map((c) => [c.nodeId, c]));
    this.#workers = retainLinkedRows(this.#workers, overview.workers, overview.computers);
    this.projects = retainProjects(this.projects, overview.projects, overview.computers);
    const retained = retainLinkedRows([...this.threads.values()], threads, overview.computers);
    const visible = new Map(retained.flatMap((t) => (t.deletedAt ? [] : [[t.id, t] as const])));

    // Reconcile deletions and restores that happened while the overview stream was disconnected.
    for (const [id, thread] of this.threads)
      if (!visible.has(id) && thread.status !== "archived") this.#deleted.add(id);

    for (const id of visible.keys()) this.#deleted.delete(id);

    if (this.lastUsedAgent) this.#deleted.delete(this.lastUsedAgent.id);
    this.threads = visible;
  }

  /** `gap`: the stream reconnected, so state kept elsewhere reads again (`resyncs`); a peer refresh does not. */
  async resync(signal: AbortSignal, gap = true): Promise<void> {
    const get = async (path: string) => {
      const response = await fetch(path, {
        headers: { accept: "application/json" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });

      if (!response.ok) {
        const failure = await bodyJson(response).catch(() => null);

        if (isJsonObject(failure) && failure["scope"] === "computer") throw new ComputerAway();
        throw new Error(`HTTP ${response.status}`);
      }

      return response.json();
    };

    try {
      const [overview, threads] = await Promise.all([get("/api/overview"), get("/api/threads")]);

      if (signal.aborted) return;
      this.#replace(
        decode(ui.GetOverviewResponseSchema, overview),
        decode(ui.ListThreadsResponseSchema, threads).threads,
      );
      this.connection = "live";

      if (gap) this.resyncs += 1;
    } catch (cause) {
      if (signal.aborted) return;
      throw cause;
    }
  }

  /**
   * The tab's thread selection (warm heads and the open thread). The open stream follows it in place; a new
   * connection opens with it.
   */
  select(heads: string, active: string): void {
    this.#selection = { heads, active };
    void this.#sendSelection();
  }

  /** One SSE per tab, kept open across navigation: only a dropped stream reconnects and resyncs. */
  connect(): () => void {
    let ready: (() => void) | undefined;
    let gap = false;
    let opening = "";

    const stop = liveSource("/api/overview/events", {
      url: () => {
        this.#stream = undefined;
        opening = selectionKey(this.#selection);

        return `/api/overview/events?${new URLSearchParams({ ...this.#selection, readRefresh: "1" })}`;
      },
      onstatus: (state) => {
        this.recovery = state;
        this.connection = state.status;
      },
      // HTTP ready precedes the shared snapshot; availability is confirmed after that snapshot arrives.
      onopen: (reconnected, signal) =>
        new Promise<void>((resolve) => {
          gap = reconnected;

          const finish = () => {
            signal.removeEventListener("abort", finish);
            resolve();
          };

          ready = finish;
          signal.addEventListener("abort", finish, { once: true });

          if (signal.aborted) finish();
        }),
      events: {
        "read-model": receiveBffRead,
        "overview-subscription": (data) => {
          const frame = JSON.parse(data);

          const id = isJsonObject(frame) ? frame["id"] : undefined;

          if (!isString(id)) throw new Error("Invalid overview subscription");
          this.#stream = { id, sent: opening };
          void this.#sendSelection();
        },
        "overview-snapshot": (data) => {
          const frame = JSON.parse(data);

          if (!isJsonObject(frame) || !isNumber(frame["revision"]) || frame["update"] === undefined)
            throw new Error("Invalid overview snapshot");
          this.apply(decode(ui.OverviewUpdateSchema, frame["update"]));

          if (gap || this.#revision !== frame["revision"]) {
            this.#revision = frame["revision"];
            this.resyncs += 1;
          }

          gap = false;

          ready?.();
        },
      },
      ondrop: () => {
        this.#stream = undefined;
        this.pushed = new Set();

        if (this.connection === "live") this.connection = "reconnecting";
      },
      onfailure: () => (this.connection = "unavailable"),
      onmessage: (data) => {
        const update = decode(ui.OverviewUpdateSchema, JSON.parse(data));
        this.apply(update);
      },
    });

    return () => {
      stop();
      this.#stream = undefined;
    };
  }

  /** One request at a time; it always sends the latest selection. */
  async #sendSelection(): Promise<void> {
    if (this.#selecting) return;
    this.#selecting = true;

    try {
      for (;;) {
        const stream = this.#stream;
        const selection = this.#selection;

        if (!stream || stream.sent === selectionKey(selection)) return;

        const response = await fetch(`/api/overview/events/${encodeURIComponent(stream.id)}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ heads: selection.heads.split(",").filter(Boolean), active: selection.active }),
        }).catch(() => undefined);

        if (this.#stream !== stream) continue;

        if (response?.ok) stream.sent = selectionKey(selection);
        // The stream is gone; its replacement opens with the current selection.
        else if (response?.status === 404) return;
        else await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } finally {
      this.#selecting = false;
    }
  }
}

function selectionKey(selection: { heads: string; active: string }) {
  return `${selection.heads}|${selection.active}`;
}

function upsert<T>(list: readonly T[], value: T, key: (v: T) => string): T[] {
  const index = list.findIndex((item) => key(item) === key(value));

  return index >= 0 ? list.with(index, value) : [...list, value];
}

const KEY = Symbol("overview");
export const provideOverview = (state: OverviewState) => setContext(KEY, state);
export const useOverview = () => getContext<OverviewState>(KEY);
