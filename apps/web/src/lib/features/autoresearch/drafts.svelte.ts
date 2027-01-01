import type { ResearchConfig } from "@canopy/domain/autoresearch";
import { SvelteMap } from "svelte/reactivity";
import { rejection, type ResearchApi } from "./api.ts";
import { draftStorage, type DraftRecord } from "./draft-storage.ts";

type Turn = NonNullable<DraftRecord["turn"]>;

const deliveryIssue = "Could not confirm delivery. Check the connection and send the same message again.";

export class ResearchDraft {
  fields = $state.raw<DraftRecord["fields"]>();
  updated = $state(0);
  editing = $state(false);
  cursors: readonly string[] = [];
  turn = $state.raw<Turn>();
  messages = $state.raw<DraftRecord["messages"]>([]);
  input = $state("");
  error = $state("");
  sending = $state(false);
  starting = $state(false);
  started = $state("");
  temporary = $state(false);
  #attempt?: DraftRecord["attempt"];
  #start?: { id: string; settings: string };
  #removed = false;

  constructor(
    private readonly book: DraftBook,
    readonly id: string,
    saved?: DraftRecord,
  ) {
    if (!saved) return;

    this.fields = saved.fields;
    this.updated = saved.updated;
    this.editing = saved.editing;
    this.cursors = saved.cursors;
    this.input = saved.input;
    this.turn = saved.turn;
    this.messages = saved.messages;
    this.#attempt = saved.attempt;

    if (saved.attempt) this.error = deliveryIssue;
    else if (saved.turn?.reply.status === "failed") this.error = saved.turn.reply.message;
  }

  get title() {
    return (
      this.fields?.question.trim() ||
      this.messages[0]?.text ||
      this.input.trim() ||
      this.fields?.scenarioPath.trim() ||
      this.fields?.metric.trim() ||
      this.fields?.advanced["instructions"]?.trim() ||
      "Untitled draft"
    );
  }

  get status() {
    if (this.starting) return "Starting run";

    if (this.sending) return "Sending message";

    if (this.error) return "Needs attention";

    if (this.turn?.reply.status === "running") return "Planning";

    if (this.turn?.reply.config) return "Proposal ready";

    if (this.turn && !this.editing) return "Reply received";

    if (this.fields?.mode === "measure") return "Experiment";

    return this.fields?.mode === "scenario" ? "Scenario file" : "Web sources";
  }

  update(fields: DraftRecord["fields"], editing: boolean, cursors: readonly string[]) {
    this.fields = fields;
    this.editing = editing;
    this.cursors = cursors;
    this.#save();
  }

  #save() {
    if (this.#removed || !this.fields) return;
    this.updated = Date.now();
    this.book.entries.set(this.id, this);
    this.temporary = !this.book.storage.write(this.id, {
      id: this.id,
      updated: this.updated,
      fields: this.fields,
      editing: this.editing,
      cursors: this.cursors,
      turn: this.turn,
      messages: this.messages,
      input: this.input,
      attempt: this.#attempt,
    });
  }

  clear() {
    this.fields = undefined;
    this.temporary = false;
    this.book.entries.delete(this.id);
    this.book.storage.write(this.id);
  }

  remove() {
    this.#removed = true;
    this.clear();
  }

  restart() {
    this.turn = undefined;
    this.messages = [];
    this.#attempt = undefined;
    this.sending = false;
    this.error = "";
    this.#save();
  }

  editMessage(value: string) {
    this.input = value;
    const turn = this.turn;

    if (turn?.reply.suggestedReply) {
      this.turn = { ...turn, reply: { ...turn.reply, suggestedReply: undefined } };
      this.#save();
    }
  }

  applied() {
    const turn = this.turn;

    if (turn) this.turn = { ...turn, reply: { ...turn.reply, config: undefined } };
    this.#save();
  }

  // The draft owns the request even before the gateway has created a planning thread.
  async send(api: ResearchApi, draft: ResearchConfig, message: string) {
    if (this.sending || this.turn?.reply.status === "running" || this.#removed) return;
    const threadId = this.turn?.reply.threadId;
    const settings = JSON.stringify([draft, threadId, message]);

    if (this.#attempt?.settings !== settings) this.#attempt = { settings, id: crypto.randomUUID() };
    const attempt = this.#attempt;
    this.sending = true;
    this.error = "";
    this.#save();

    try {
      const reply = await api.plans.plan(attempt.id, draft, message, threadId);

      if (this.#removed || this.#attempt !== attempt) return;
      this.#attempt = undefined;
      this.input = "";
      this.messages = [...this.messages, { from: "You", text: message }];
      this.#receive({ id: attempt.id, draft, reply });
    } catch (cause) {
      if (this.#attempt === attempt) this.error = (cause instanceof Error && rejection(cause)) || deliveryIssue;
    } finally {
      if (!this.#attempt || this.#attempt === attempt) this.sending = false;
    }
  }

  #receive(next: Turn) {
    this.turn = next;

    if (next.reply.status === "failed")
      this.error = next.reply.message || "The agent couldn’t finish. Check the planning thread.";

    if (next.reply.status === "ready") this.messages = [...this.messages, { from: "Agent", text: next.reply.message }];
    this.#save();
  }

  // Poll while the history is visible. Leaving Autoresearch cancels reads, never sends.
  follow(api: ResearchApi, active: boolean) {
    $effect(() => {
      const current = this.turn;

      if (current?.reply.status !== "running" || this.error) return;
      const poll = new AbortController();

      let delay = 2500;
      let timer: ReturnType<typeof setTimeout>;

      const read = async () => {
        try {
          const reply = await api.plans.proposal(current.id, current.reply.threadId, poll.signal);

          if (poll.signal.aborted || this.turn !== current || this.#removed) return;

          if (reply.threadId !== current.reply.threadId) {
            this.error = "Canopy couldn’t match this reply. Open the planning thread to check.";

            return;
          }

          if (reply.status === "running") {
            delay = Math.min(delay * 1.5, active ? 5000 : 30000);
            timer = setTimeout(() => void read(), delay);
          } else this.#receive({ ...current, reply });
        } catch (cause) {
          if (!poll.signal.aborted && this.turn === current)
            this.error =
              (cause instanceof Error && rejection(cause)) ||
              "Could not load the reply. Check the connection and retry.";
        }
      };

      timer = setTimeout(() => void read(), 0);

      return () => {
        clearTimeout(timer);
        poll.abort();
      };
    });
  }

  async start(api: ResearchApi, config: ResearchConfig) {
    if (this.starting || this.#removed) return;
    const settings = JSON.stringify(config);

    if (this.#start?.settings !== settings) this.#start = { id: crypto.randomUUID(), settings };
    this.starting = true;

    try {
      await api.change("start", this.#start.id, config);
      this.started = this.#start.id;
      this.remove();
    } finally {
      this.starting = false;
    }
  }
}

class DraftBook {
  readonly entries = new SvelteMap<string, ResearchDraft>();
  readonly storage;

  constructor(scope: string) {
    this.storage = draftStorage(scope);

    for (const saved of this.storage.load()) this.entries.set(saved.id, new ResearchDraft(this, saved.id, saved));
  }

  open(id: string) {
    return this.entries.get(id) ?? new ResearchDraft(this, id);
  }
}

const books = new Map<string, DraftBook>();

export function researchDrafts(scope: string) {
  let book = books.get(scope);

  if (!book) {
    book = new DraftBook(scope);
    books.set(scope, book);
  }

  return book;
}

export const draftHref = (id: string) => `/autoresearch?draft=${encodeURIComponent(id)}`;
