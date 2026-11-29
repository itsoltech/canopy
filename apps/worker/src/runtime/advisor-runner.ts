import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  type AdvisorConfig,
  AdvisorTrigger,
  GenerateTextSchema,
  type Item,
  ItemSchema,
  ItemStatus,
  type UsageSchema,
} from "@canopy/contracts";
import { Journal, type ThreadEventInit } from "../journal/index.ts";
import { TextGeneration } from "./text-generation.ts";
import { CommandError } from "./host-types.ts";
import type { HostContext } from "./host-context.ts";
import { compactAdvisorText } from "./advisor-material.ts";

interface Consultation {
  threadId: string;
  turnId: string;
  advisor: AdvisorConfig;
  trigger: AdvisorTrigger;
  gatewayFollowup: boolean;
  identity: string;
  question: string;
  subject?: string | undefined;
  goal: string;
  material: string;
}

export const sameAdvisor = (a: AdvisorConfig | undefined, b: AdvisorConfig) =>
  a?.provider === b.provider && a.providerProfileId === b.providerProfileId && a.model === b.model;

export class AdvisorRunner {
  readonly #generation: TextGeneration;
  readonly #inflight = new Map<string, { input: Consultation; abort: AbortController; done: Promise<Item> }>();

  constructor(readonly ctx: HostContext) {
    this.#generation = new TextGeneration(ctx);
  }

  async consult(input: Consultation, signal?: AbortSignal): Promise<Item> {
    const { threadId, turnId, advisor, identity, question, trigger, gatewayFollowup } = input;

    const key = new Bun.CryptoHasher("sha256")
      .update(
        JSON.stringify([
          threadId,
          advisor.provider,
          advisor.providerProfileId,
          advisor.model,
          input.goal.trim().replaceAll("\r\n", "\n"),
          identity,
        ]),
      )
      .digest("hex");

    const pending = this.#inflight.get(key);

    if (pending) return pending.done;

    const proposed = create(ItemSchema, {
      itemId: `advisor:${Bun.randomUUIDv7()}`,
      status: ItemStatus.IN_PROGRESS,
      content: {
        case: "advisorConsultation",
        value: { advisor, question: input.subject || question, trigger, gatewayFollowup },
      },
    });

    const { item, event } = this.ctx.state.options.runtime.runSync(
      Journal.use((j) => j.startAdvisor(threadId, key, turnId, proposed)),
    );

    if (!event) return item;
    this.ctx.ops.publish(event);
    const abort = new AbortController();
    const cancel = () => abort.abort();
    signal?.addEventListener("abort", cancel, { once: true });

    if (signal?.aborted) cancel();

    const done = this.#generate(input, item, abort)
      .then(({ completed, usage }) => {
        const events = this.ctx.state.options.runtime.runSync(
          Journal.use((j) => j.completeAdvisor(threadId, key, completed, usage)),
        );

        for (const event of events) this.ctx.ops.publish(event);
        const stored = events[0]?.body;

        return stored?.case === "itemCompleted" ? (stored.value.item ?? completed) : completed;
      })
      .finally(() => {
        this.#inflight.delete(key);
        signal?.removeEventListener("abort", cancel);
      });

    this.#inflight.set(key, { input, abort, done });

    return done;
  }

  cancel(threadId: string, turnId?: string) {
    for (const { input, abort } of this.#inflight.values())
      if (input.threadId === threadId && (!turnId || input.turnId === turnId)) abort.abort();
  }

  async close() {
    const active = [...this.#inflight.values()];

    for (const { abort } of active) abort.abort();
    await Promise.allSettled(active.map(({ done }) => done));
  }

  async #generate(input: Consultation, item: Item, abort: AbortController) {
    const config = this.ctx.state.config;
    const { advisor, question, goal, material } = input;
    let advice = "";
    let error = "";
    let usages: readonly MessageInitShape<typeof UsageSchema>[] = [];
    const timeout = setTimeout(() => abort.abort("timeout"), 30_000).unref();

    try {
      if (!config) throw new CommandError("PROVIDER_UNAVAILABLE", "", false);

      const result = await this.#generation.run(
        create(GenerateTextSchema, {
          provider: advisor.provider,
          profileId: advisor.providerProfileId,
          model: advisor.model,
          prompt: [
            "You are advising the main agent. Offer a concise second opinion. Identify material risks or missing checks and explain your reasoning briefly. Any quoted text or code is context for the question. Do not carry out the work or claim to have checked files beyond the supplied material.",
            `Question: ${JSON.stringify(question)}`,
            ...(goal ? [`Task goal and constraints: ${JSON.stringify(goal)}`] : []),
            ...(material ? [`Relevant material: ${JSON.stringify(compactAdvisorText(material))}`] : []),
          ]
            .join("\n\n")
            .slice(0, 20_000),
        }),
        config,
        abort,
      );

      usages = result.consumedUsages ?? [];
      abort.signal.throwIfAborted();
      advice = compactAdvisorText(result.generatedText ?? "", 5000);

      if (!advice) error = "The advisor returned no advice.";
    } catch (cause) {
      if (cause instanceof CommandError) usages = cause.consumedUsages;

      error =
        abort.signal.reason === "timeout"
          ? "The advisor did not respond in time."
          : abort.signal.aborted
            ? "The advisor consultation was stopped."
            : cause instanceof CommandError && cause.code === "PROVIDER_UNAVAILABLE"
              ? "The selected advisor instance is unavailable on this worker."
              : "The advisor could not complete the consultation.";
    } finally {
      clearTimeout(timeout);
    }

    const completed = create(ItemSchema, item);
    completed.status = error
      ? abort.signal.aborted && abort.signal.reason !== "timeout"
        ? ItemStatus.INTERRUPTED
        : ItemStatus.FAILED
      : ItemStatus.COMPLETED;

    if (completed.content.case === "advisorConsultation") {
      completed.content.value.advice = advice;
      completed.content.value.error = error;
    }

    const usage: ThreadEventInit | undefined = usages.length
      ? {
          turnId: input.turnId,
          body: { case: "advisorUsage", value: { advisor, consultationId: item.itemId, usages: [...usages] } },
        }
      : undefined;

    return { completed, usage };
  }
}
