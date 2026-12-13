import { Code, ConnectError } from "@connectrpc/connect";
import { equals } from "@bufbuild/protobuf";
import { bots, ItemSchema, ui } from "@canopy/contracts";
import { sameItems } from "@canopy/domain/same-items";
import { readDecisions, type Client, type Decision, type Source } from "./decision";

type Read = Decision[] | "failed";

interface Job {
  source: Source;
  delay: number;
  timer?: ReturnType<typeof setTimeout>;
  active?: AbortController;
}

const refreshMs = 5000;

function sameDecision(a: Decision, b: Decision) {
  if (a.source.name !== b.source.name || a.source.origin !== b.source.origin) return false;

  if (a.kind === "bot") return b.kind === "bot" && equals(bots.BotApprovalSchema, a.approval, b.approval);

  return (
    b.kind === "thread" &&
    equals(ui.InteractionSchema, a.interaction, b.interaction) &&
    (a.related === b.related || (!!a.related && !!b.related && equals(ItemSchema, a.related, b.related)))
  );
}

/** The overview only hints at requests. Recheck older cards even if the latest card stays the same. */
export class DecisionReads {
  private jobs = new Map<string, Job>();
  private waiting = new Set<Job>();
  private running = 0;
  private results = new Map<string, Read>();
  private listeners = new Set<() => void>();

  constructor(
    private client: Client,
    private expired: (client: Client) => Promise<void>,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.results;

  private publish(key: string, value: Read) {
    const current = this.results.get(key);

    if (
      value === current ||
      (Array.isArray(value) && Array.isArray(current) && sameItems(value, current, sameDecision))
    )
      return;
    this.results = new Map(this.results);

    this.results.set(key, value);

    for (const listener of this.listeners) listener();
  }

  update(sources: readonly Source[]) {
    const next = new Map<string, Source>();

    for (const source of sources) if (source.available) next.set(source.key, source);

    let retained: Map<string, Read> | undefined;

    for (const [key, job] of this.jobs) {
      const replacement = next.get(key);

      if (replacement && replacement.revision === job.source.revision) {
        job.source = replacement;
        continue;
      }

      job.active?.abort();
      clearTimeout(job.timer);
      this.waiting.delete(job);
      this.jobs.delete(key);

      if (!replacement) {
        retained ??= new Map(this.results);
        retained.delete(key);
      }
    }

    if (retained) {
      this.results = retained;

      for (const listener of this.listeners) listener();
    }

    for (const [key, source] of next) {
      if (this.jobs.has(key)) continue;
      const job = { source, delay: refreshMs };
      this.jobs.set(key, job);
      this.waiting.add(job);
    }

    this.drain();
  }

  refresh(key?: string) {
    const jobs = key ? [this.jobs.get(key)] : this.jobs.values();

    for (const job of jobs) {
      if (!job || job.active) continue;
      clearTimeout(job.timer);
      this.waiting.add(job);
    }

    this.drain();
  }

  private drain() {
    for (const job of this.waiting) {
      if (this.running >= 4) return;
      this.waiting.delete(job);
      this.running++;
      void this.run(job);
    }
  }

  private async run(job: Job) {
    const { source } = job;
    const controller = new AbortController();
    job.active = controller;
    const { signal } = controller;

    try {
      const decisions = await readDecisions(this.client, source, signal);

      if (!signal.aborted) this.publish(source.key, decisions);
      job.delay = refreshMs;
    } catch (error) {
      if (signal.aborted) return;
      job.delay = Math.min(job.delay * 2, 60000);
      this.publish(source.key, "failed");

      if (ConnectError.from(error).code === Code.Unauthenticated) void this.expired(this.client);
    } finally {
      this.running--;
      delete job.active;

      if (!signal.aborted) job.timer = setTimeout(() => this.refresh(source.key), job.delay);
      this.drain();
    }
  }
}
