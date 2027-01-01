import type { ResearchConfig, ResearchPlanReply } from "@canopy/domain/autoresearch";
import { isString } from "@canopy/domain/json";
import { sameItems } from "@canopy/domain/same-items";
import type { QueryCache } from "@canopy/domain/shared-query";
import type { ResearchRequest } from "@canopy/ui/autoresearch-client";
import type { researchPlans } from "@canopy/ui/autoresearch-plans";
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from "expo-crypto";
import { researchFailure } from "../resource";
import { historyKey, invalidateRun } from "../run-cache";
import { initialDraft, type RunDraft } from "./config";

export interface Turn {
  id: string;
  draft: RunDraft;
  config: ResearchConfig;
  message: string;
  reply: ResearchPlanReply;
  applied?: boolean;
}

interface Plan {
  message: string;
  turn?: Turn;
  earlier: { id: string; message: string; answer: string }[];
  sending: boolean;
  error: string;
}

interface Setup {
  fields: RunDraft;
  editing: boolean;
  starting: boolean;
  error: string;
  closed?: "discarded" | "started";
  run?: string;
}

type Plans = ReturnType<typeof researchPlans>;

const emptyPlan: Plan = { message: "", earlier: [], sending: false, error: "" };

export function samePlacement(a: RunDraft, b: RunDraft) {
  return (
    a.projectId === b.projectId &&
    a.workspaceId === b.workspaceId &&
    a.agent?.provider === b.agent?.provider &&
    a.agent?.profileId === b.agent?.profileId &&
    a.agent?.model === b.agent?.model
  );
}

function sameValues<T extends object>(a: T, b: T, ignoreBlanks = false) {
  if (a === b) return true;

  for (const key in a) {
    const value = a[key];

    if (value !== b[key] && !(ignoreBlanks && b[key] === "" && isString(value) && !value.trim())) return false;
  }

  for (const key in b) if (!(key in a) && b[key] !== undefined) return false;

  return true;
}

function editable({ agent: _agent, advanced, branch, fleet, ...fields }: RunDraft) {
  fields.strategy ??= "auto";
  fields.stopOnExhaustion ??= false;
  fields.directed ??= false;

  return { advanced, branch, fleet, fields };
}

// Compare editable values, including inactive fields and unfinished numbers. Model labels can change on refresh.
export function sameSetup(a: RunDraft, b: RunDraft, ignoreBlanks = false) {
  if (a === b) return true;

  if (!samePlacement(a, b)) return false;
  const { advanced, branch, fleet, fields } = editable(a);
  const { advanced: options, branch: origin, fleet: workers, fields: other } = editable(b);

  if (
    !sameValues(fields, other, ignoreBlanks) ||
    !sameValues(advanced, options, ignoreBlanks) ||
    !sameValues(branch ?? {}, origin ?? {})
  )
    return false;

  if (fleet === workers) return true;
  const { workspaceIds, reuse, ...rest } = fleet;
  const { workspaceIds: ids, reuse: files, ...choices } = workers;

  return sameValues(rest, choices, ignoreBlanks) && sameItems(workspaceIds, ids) && sameItems(reuse, files, sameValues);
}

class DraftBook {
  readonly key = randomUUID();
  readonly entries = new Map<string, ResearchDraft>();
  private listeners = new Set<() => void>();
  private revision = 0;

  constructor(readonly queries: QueryCache) {}

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);

    return () => this.listeners.delete(notify);
  };

  snapshot = () => this.revision;

  save(draft: ResearchDraft, move = false) {
    if (this.queries.disposed) return;
    const saved = draft.saved;

    if (move || !saved) this.entries.delete(draft.id);

    if (saved) this.entries.set(draft.id, draft);
    this.revision++;

    for (const notify of this.listeners) notify();
  }
}

// Session queries belong to one paired client and survive address changes and reconnects.
const books = new WeakMap<QueryCache, DraftBook>();

export function draftsFor(queries: QueryCache) {
  let book = books.get(queries);

  if (!book) {
    book = new DraftBook(queries);
    books.set(queries, book);
  }

  return book;
}

export class ResearchDraft {
  readonly id = randomUUID();
  private setup: Setup;
  private plan = emptyPlan;
  private delivery?: { id: string; payload: string };
  private startRequest?: { id: string; digest: string };

  constructor(
    private readonly book: DraftBook,
    fields = initialDraft,
  ) {
    this.setup = { fields, editing: fields !== initialDraft, starting: false, error: "" };
  }

  getSetup = () => this.setup;
  getPlan = () => this.plan;
  subscribe = (notify: () => void) => this.book.subscribe(notify);

  get saved() {
    const { fields, closed } = this.setup;

    if (closed) return false;

    if (this.plan.turn || this.plan.sending || this.plan.message.trim() || fields.question.trim()) return true;

    return !sameSetup(fields, initialDraft, true);
  }

  private get locked() {
    return this.book.queries.disposed || !!this.setup.closed || this.setup.starting;
  }

  save() {
    this.book.save(this);
  }

  discard() {
    if (this.locked) return;
    this.setup = { ...this.setup, closed: "discarded" };
    this.delivery = undefined;
    this.save();
  }

  showEditor(editing: boolean) {
    if (this.locked || editing === this.setup.editing) return;
    this.setup = { ...this.setup, editing };
    this.save();
  }

  edit(fields: RunDraft, editing = this.setup.editing) {
    if (this.locked) return;

    if (!samePlacement(this.setup.fields, fields)) this.clearPlan();
    this.setup = { fields, editing, starting: false, error: "" };
    this.book.save(this, true);
  }

  private clearPlan() {
    this.delivery = undefined;
    this.plan = { ...emptyPlan, message: this.plan.message };
  }

  reset() {
    if (this.locked) return;
    this.clearPlan();
    this.save();
  }

  write(message: string) {
    if (this.locked || this.plan.sending) return;
    const { turn } = this.plan;
    this.plan = {
      ...this.plan,
      message,
      turn: turn?.reply.suggestedReply ? { ...turn, reply: { ...turn.reply, suggestedReply: undefined } } : turn,
    };
    this.book.save(this, true);
  }

  apply(turn: Turn, fields: RunDraft) {
    if (this.locked || turn !== this.plan.turn || this.plan.sending || !sameSetup(turn.draft, this.setup.fields))
      return;
    this.plan = { ...this.plan, turn: { ...turn, applied: true } };
    this.edit(fields, true);
  }

  // Screens can disappear during delivery. Only the draft owns this paid request and its manual retry key.
  async send(plans: Plans, config: ResearchConfig, message: string) {
    const { turn, sending, earlier } = this.plan;

    if (this.locked || sending || turn?.reply.status === "running" || !message) return;
    const draft = this.setup.fields;
    const threadId = turn?.reply.threadId;
    const payload = JSON.stringify({ config, message, threadId });
    const delivery = this.delivery?.payload === payload ? this.delivery : { id: randomUUID(), payload };
    this.delivery = delivery;
    this.plan = { ...this.plan, sending: true, error: "" };
    this.save();

    try {
      const reply = await plans.plan(delivery.id, config, message, threadId);

      if (this.delivery !== delivery || this.setup.closed || this.book.queries.disposed) return;
      this.delivery = undefined;
      this.plan = {
        ...emptyPlan,
        turn: { id: delivery.id, draft, config, message, reply },
        earlier: turn ? [...earlier, { id: turn.id, message: turn.message, answer: turn.reply.message }] : earlier,
      };
    } catch (cause) {
      if (this.delivery !== delivery || this.setup.closed || this.book.queries.disposed) return;
      this.plan = {
        ...this.plan,
        sending: false,
        error: researchFailure(cause, "Couldn’t confirm delivery. Check your connection and resend the same message."),
      };
    }

    this.save();
  }

  receive(turn: Turn, reply: ResearchPlanReply) {
    if (
      this.setup.closed ||
      this.book.queries.disposed ||
      this.plan.turn !== turn ||
      reply.threadId !== turn.reply.threadId
    )
      return;
    this.plan = { ...this.plan, turn: { ...turn, reply } };
    this.save();
  }

  async start(request: ResearchRequest, config: ResearchConfig) {
    if (this.locked) return;
    this.setup = { ...this.setup, starting: true, error: "" };
    this.save();
    const { queries } = this.book;

    try {
      // Remember only the retry identity, never validation results, file snapshots or permissions.
      const payload = JSON.stringify(config);
      const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, payload);

      if (queries.disposed) return;

      if (this.startRequest?.digest !== digest) this.startRequest = { digest, id: randomUUID() };
      const { id } = this.startRequest;
      await request("start", id, payload);

      if (queries.disposed) return;
      this.setup = { ...this.setup, starting: false, closed: "started", run: id };
      this.delivery = undefined;
    } catch (cause) {
      if (queries.disposed) return;

      const error = researchFailure(
        cause,
        "Couldn’t confirm the start. Check the run history before trying again.",
        "setup",
      );

      this.setup = { ...this.setup, starting: false, error };
    }

    this.save();
    queries.invalidate(historyKey);

    if (this.startRequest) invalidateRun(queries, this.startRequest.id);
  }
}
