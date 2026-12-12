import { goto } from "$app/navigation";
import { awayReason } from "#lib/features/computers/computers.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { workspaceStore } from "#lib/features/workspace/workspace.svelte.ts";
import { HttpError } from "#lib/shared/http.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { openProjectMessage } from "../project-message-jump.svelte.ts";
import { answerPage, readAnswer, type ResultRef } from "./results.ts";
import { pointer, sameAnswer, sides, type Review, type Side } from "./reviews.ts";

type Loaded = NonNullable<Awaited<ReturnType<typeof readAnswer>>>;

type State = "loading" | "empty" | "missing" | "error" | Loaded;

export class Comparison {
  review = $state.raw<Review>()!;
  states = $state.raw<Record<Side, State>>({ A: "loading", B: "loading" });
  saved = $state(true);
  checking = $state<Side>();
  #requests = new Map<Side, AbortController>();

  constructor(
    readonly projectId: string,
    readonly overview: OverviewState,
    initial: Review,
    readonly save: (review: Review) => boolean,
  ) {
    this.review = initial;
  }

  connect() {
    for (const side of sides) void this.load(side);

    const off = this.overview.subscribe(({ change }) => {
      if (change.case !== "thread") return;
      const thread = change.value;

      for (const side of sides) {
        const target = this.review[side];

        if (target.threadId !== thread.id) continue;

        if (thread.deletedAt || thread.projectId !== this.projectId || thread.rewindPending) {
          this.#requests.get(side)?.abort();
          this.set(side, "missing");
        } else if (target.ref && thread.status !== "running" && thread.status !== "waiting_input" && !this.checking) {
          const previous = this.states[side];

          if (
            previous === "missing" ||
            (previous !== "loading" && this.loaded(side)?.thread.lastSeq !== thread.lastSeq)
          )
            void this.load(side, true);
        }
      }
    });

    return () => {
      off();

      for (const request of this.#requests.values()) request.abort();
    };
  }

  private set(side: Side, state: State) {
    this.states = { ...this.states, [side]: state };
  }

  update(patch: Partial<Review>) {
    this.review = { ...this.review, ...patch };
    this.saved = this.save(this.review);
  }

  select(side: Side, result: ResultRef) {
    if (result.threadId === this.review[side === "A" ? "B" : "A"].threadId) return;

    if (!sameAnswer(this.review[side].ref, result)) {
      this.update({
        [side]: { threadId: result.threadId, ref: pointer(result) },
        choice: "",
        criteria: this.review.criteria.map(({ name }) => ({ name, pick: "" })),
      });
    }

    void this.load(side);
  }

  loaded(side: Side) {
    const state = this.states[side];

    if (state === "loading" || state === "empty" || state === "missing" || state === "error") return;
    const thread = this.overview.liveThread(state.thread);

    if (!thread || thread.deletedAt || thread.projectId !== this.projectId || thread.rewindPending) return;

    if (thread.nodeId && awayReason(this.overview.computer(thread.nodeId))) return;

    return state;
  }

  get ready() {
    return !!this.loaded("A") && !!this.loaded("B");
  }

  async load(side: Side, verify = false): Promise<boolean> {
    this.#requests.get(side)?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    this.#requests.set(side, controller);
    const { threadId, ref } = this.review[side];

    if (!verify) this.set(side, "loading");

    try {
      const current = ref ?? (threadId && (await answerPage(this.projectId, threadId, signal)).answers[0]);
      signal.throwIfAborted();

      if (!current) {
        this.set(side, "empty");

        return false;
      }

      const result = await readAnswer(this.projectId, current, signal);
      signal.throwIfAborted();

      if (!result || result.thread.rewindPending) {
        this.set(side, "missing");

        return false;
      }

      if (!ref || current.boundary !== result.answer.boundary)
        this.update({ [side]: { threadId, ref: pointer(result.answer) } });
      this.set(side, result);

      return !!this.loaded(side);
    } catch (error) {
      if (!signal.aborted)
        this.set(side, error instanceof HttpError && [401, 403, 404].includes(error.status) ? "missing" : "error");

      return false;
    }
  }

  /** Recheck both sources before recording a decision or following it. */
  async choose(side: Side, follow = false) {
    if (this.checking || !this.ready) return;

    if (!follow && this.review.choice === side) {
      this.update({ choice: "" });

      return;
    }

    this.checking = side;

    try {
      const verified = await Promise.all(sides.map((key) => this.load(key, true)));

      if (!verified.every(Boolean) || !this.ready) return;

      if (!follow) {
        this.update({ choice: side });

        return;
      }

      await this.open(side);
    } finally {
      this.checking = undefined;
    }
  }

  async open(side: Side, itemId?: string) {
    const loaded = this.loaded(side);

    if (!loaded) return;
    const { threadId, turnId } = loaded.answer;

    if (itemId) {
      await openProjectMessage({ threadId, turnId, sourceThreadId: threadId, itemId }, "comparison");

      return;
    }

    workspaceStore.view(threadId).select("thread");

    try {
      await goto(`/threads/${encodeURIComponent(threadId)}`);
    } catch {
      toast("Could not open the thread. Try again.", { tone: "error" });
    }
  }
}
