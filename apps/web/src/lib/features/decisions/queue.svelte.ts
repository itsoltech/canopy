import { untrack } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { sharesThreads } from "@canopy/domain/computer-presence";
import { REMOTE_BOTS } from "@canopy/domain/computers";
import { botList } from "#lib/features/bots/bot-list.svelte.ts";
import { activitySources } from "#lib/features/desktop/activity-sources.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import { subscribeTime } from "#lib/shared/ticker.ts";
import { compareDecisions, readDecisions, sourcePath, type Decision, type Source } from "./decision.ts";

interface Candidate {
  source: Source;
  revision: string;
  available: boolean;
}

type Read = { decisions: Decision[]; failed: boolean };

/** Bound concurrent reads even when many side threads ask at the same time. */
class RequestReads {
  readonly results = new SvelteMap<string, Read>();
  readonly settled = new SvelteSet<string>();
  readonly #active = new Map<string, AbortController>();
  readonly #pending = new Set<string>();
  #sources = new Map<string, Candidate>();

  update(sources: Candidate[]) {
    const next = new Map<string, Candidate>();

    for (const entry of sources) {
      if (entry.available) next.set(sourcePath(entry.source), entry);
    }

    for (const key of this.#sources.keys()) {
      if (next.has(key)) continue;
      this.results.delete(key);
      this.#active.get(key)?.abort();
      this.#pending.delete(key);
    }

    for (const [key, entry] of next) {
      if (this.#sources.get(key)?.revision === entry.revision) continue;
      // Supersede any read started before an overview change.
      this.#active.get(key)?.abort();
      this.#pending.add(key);
    }

    this.#sources = next;
    this.#drain();
  }

  refresh() {
    for (const key of this.#sources.keys()) this.#pending.add(key);
    this.#drain();
  }

  #drain() {
    for (const key of this.#pending) {
      if (this.#active.size >= 4) return;

      if (this.#active.has(key)) continue;
      const entry = this.#sources.get(key);
      this.#pending.delete(key);

      if (!entry) continue;
      const controller = new AbortController();
      this.#active.set(key, controller);
      void this.#load(key, entry.source, controller.signal);
    }
  }

  async #load(key: string, source: Source, signal: AbortSignal) {
    try {
      const decisions = await readDecisions(source, signal);

      if (!signal.aborted) this.results.set(key, { decisions, failed: false });
    } catch {
      if (!signal.aborted) this.results.set(key, { decisions: [], failed: true });
    } finally {
      this.#active.delete(key);
      this.#drain();
    }
  }
}

/** Overview hints select sources only. A single hint can represent multiple requests or a parent-only request. */
export function useDecisionQueue() {
  const overview = useOverview();
  const settings = useSettings();
  const gateway = useGatewayCapabilities();
  const reads = new RequestReads();
  const botsEnabled = $derived(settings.moduleEnabled("bots") && gateway?.supportsMethod("ListBots"));
  const index = $derived(gateway && activitySources(overview, settings, gateway));

  const candidates = $derived.by(() => {
    const sources: Candidate[] = [];

    if (!index) return sources;
    const { computers, threads, bots, staleBotHomes } = index;

    function connected(node: string) {
      const home = computers.get(node);

      return home && !home.unavailableReason && sharesThreads(home) ? home : undefined;
    }

    // A request can explicitly target the owner even when the thread defaults to its parent.
    if (threads)
      for (const thread of threads.values()) {
        if (
          thread.deletedAt ||
          thread.archivedAt ||
          thread.status === "archived" ||
          thread.worktree?.removedAt ||
          thread.rewindPending ||
          thread.status === "failed" ||
          !(thread.hasPendingRequests ?? thread.pendingInteractions > 0)
        )
          continue;
        sources.push({
          source: { kind: "thread", thread },
          revision: `${thread.pendingInteractions}:${thread.noticeInteractionId}`,
          available: !thread.nodeId || !!connected(thread.nodeId),
        });
      }

    for (const bot of bots) {
      const card = bot.pendingApproval;

      // ListBots only falls back to a thread projection when there are no bot cards.
      if (bot.archived || card?.status !== "pending" || card.threadId) continue;
      sources.push({
        source: { kind: "bot", bot },
        revision: card.id,
        available:
          !bot.nodeId ||
          (!staleBotHomes.has(bot.nodeId) && !!connected(bot.nodeId)?.capabilities.includes(REMOTE_BOTS)),
      });
    }

    return sources;
  });

  let now = $state(Date.now());
  $effect(() => (botsEnabled ? botList.use() : undefined));
  $effect(() => {
    const next = candidates;
    untrack(() => reads.update(next));
  });
  $effect(() => () => reads.update([]));
  $effect(() => subscribeTime((time) => (now = time)));
  // A second device can resolve an older card without changing the latest card in the overview.
  $effect(() => {
    let first = true;

    return subscribeTime(() => {
      if (!first) reads.refresh();
      first = false;
    }, 5000);
  });

  const failed = $derived(
    candidates.filter(({ source, available }) => !available || reads.results.get(sourcePath(source))?.failed),
  );

  const pending = $derived(
    candidates.some(({ source, available }) => available && !reads.results.has(sourcePath(source))),
  );

  const rows = $derived(
    candidates
      .flatMap(({ source, available }) => (available ? (reads.results.get(sourcePath(source))?.decisions ?? []) : []))
      .sort(compareDecisions),
  );

  const decisions = $derived(
    rows.filter((d) => !reads.settled.has(d.key) && (d.expiresAt === undefined || d.expiresAt > now)),
  );

  return {
    get now() {
      return now;
    },
    get decisions() {
      return decisions;
    },
    get failed() {
      return failed;
    },
    get unavailable() {
      return !index || (botsEnabled && !!botList.error);
    },
    get loading() {
      return pending || (botsEnabled && !botList.synchronized && !botList.error);
    },
    canOpen(source: Source) {
      if (!index) return false;

      if (source.kind === "thread") return index.threads?.has(source.thread.id);

      return index.bots.some((bot) => bot.id === source.bot.id && !bot.archived);
    },
    refresh() {
      reads.refresh();

      if (botsEnabled) void botList.refresh();
    },
    settle(key: string) {
      // A late response to a read started before the decision cannot restore the form.
      reads.settled.add(key);
      reads.refresh();
    },
  };
}

export type DecisionQueue = ReturnType<typeof useDecisionQueue>;
