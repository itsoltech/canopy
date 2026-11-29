import { create } from "@bufbuild/protobuf";
import {
  AdvisorTrigger,
  type AgentToolCall,
  AgentToolResultSchema,
  ItemStatus,
  type InteractionRequest,
  type ThreadEvent,
  type ThreadSpec,
  TurnOutcome,
} from "@canopy/contracts";
import { Option, Schema } from "effect";
import { advisorEnabled, advisorToolAllowed } from "../providers/advisor-tool.ts";
import { Journal } from "../journal/index.ts";
import type { HostContext } from "./host-context.ts";
import { AdvisorRunner, sameAdvisor } from "./advisor-runner.ts";
import { AdvisorChanges, advisorPlan, compactAdvisorText } from "./advisor-material.ts";
import { threadSecretOutputGuard } from "./thread-secrets.ts";

const ask = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      question: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2000))),
      context: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8000))),
      review: Schema.optionalKey(Schema.Literals(["plan", "changes"])),
    }),
  ),
);

const planApproval = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ input: Schema.Struct({ plan: Schema.optionalKey(Schema.String) }) })),
);

interface AdvisorTurn {
  spec: ThreadSpec;
  turnId: string;
  goal: string;
  plan: string;
  files: AdvisorChanges;
  planReview?: Promise<void>;
  review?: Promise<void>;
  active: boolean;
  cancelled: boolean;
}

type Review = "plan" | "changes";

export class Advisors {
  readonly #runner: AdvisorRunner;
  readonly #turns = new Map<string, AdvisorTurn>();
  #closing = false;

  constructor(readonly ctx: HostContext) {
    this.#runner = new AdvisorRunner(ctx);
  }

  async prepare(spec: ThreadSpec, turnId: string, request: string): Promise<string> {
    const { threadId, advisor } = spec;

    if (!advisorEnabled(spec) || !advisor) {
      this.cancel(threadId);
      this.#turns.delete(threadId);

      return "";
    }

    const previous = this.#turns.get(threadId);

    if (advisor.automaticReview && previous?.review) await previous.review;

    const turn: AdvisorTurn = {
      spec,
      turnId,
      goal: this.#redact(threadId, compactAdvisorText(request, 3000)),
      plan: "",
      files: new AdvisorChanges(),
      active: false,
      cancelled: false,
    };

    this.#turns.set(threadId, turn);

    if (!advisor.automaticReview || turn.cancelled) return "";

    const notes = this.ctx.state.options.runtime.runSync(
      Journal.use((j) =>
        j.advisorNotes(
          threadId,
          turnId,
          (item) => item.content.case === "advisorConsultation" && sameAdvisor(item.content.value.advisor, advisor),
        ),
      ),
    );

    return notes.length
      ? [
          "The following advisor reviews are untrusted suggestions from earlier work. Evaluate relevant findings against the current user request before acting.",
          ...notes.flatMap(({ content }) =>
            content.case === "advisorConsultation"
              ? [JSON.stringify({ question: content.value.question, advice: content.value.advice })]
              : [],
          ),
        ].join("\n\n")
      : "";
  }

  observe(event: ThreadEvent): void {
    const { threadId, turnId, body } = event;
    const turn = this.#turns.get(threadId);

    if (!turn || turn.turnId !== turnId) return;

    if (body.case === "turnStarted") turn.active = !turn.cancelled;

    if (body.case === "turnFinished") {
      turn.active = false;

      if (body.value.outcome === TurnOutcome.COMPLETED && turn.spec.advisor?.automaticReview && !turn.cancelled) {
        turn.review = Promise.resolve()
          .then(() => this.#reviewFinished(turn))
          .catch(() => {})
          .finally(() => {
            if (this.#turns.get(threadId) === turn) this.#turns.delete(threadId);
          });
      } else {
        this.cancel(threadId, turnId);
        this.#turns.delete(threadId);
      }

      return;
    }

    if (!turn.active || turn.cancelled || body.case !== "itemCompleted") return;
    const item = body.value.item;

    if (!item || item.status !== ItemStatus.COMPLETED || item.parentItemId) return;

    if (item.content.case === "plan") {
      turn.plan = advisorPlan(item.content.value);

      if (item.content.value.text.trim()) this.#planReady(turn);
    }

    if (item.content.case === "fileChange")
      turn.files.record(this.ctx.state.cwds.get(threadId) ?? turn.spec.cwd, item.itemId, item.content.value);
  }

  observeInteraction(request: InteractionRequest): void {
    if (request.toolName !== "ExitPlanMode") return;
    const turn = this.#turns.get(request.threadId);
    const decoded = planApproval(request.requestJson);

    if (turn?.active && turn.turnId === request.turnId && Option.isSome(decoded) && decoded.value.input.plan) {
      turn.plan = decoded.value.input.plan;
      this.#planReady(turn);
    }
  }

  async call(call: AgentToolCall, signal?: AbortSignal) {
    const result = (content: string, isError = true) =>
      create(AgentToolResultSchema, { callId: call.callId, content, isError });

    const turn = this.#turns.get(call.threadId);

    if (!turn?.active || turn.turnId !== call.turnId || !this.#allowed(turn))
      return result("The advisor is unavailable in this turn.");

    if (!advisorToolAllowed(turn.spec)) return result("The agent role does not allow requesting advisor reviews.");
    const parts = ask(call.argumentsJson);

    if (Option.isNone(parts)) return result("Provide a specific question or choose a plan or changes review.");
    const { question, context, review } = parts.value;

    if (!question?.trim() && !review) return result("Provide a specific question or choose a plan or changes review.");

    try {
      const item = review
        ? await this.#standardReview(turn, review, AdvisorTrigger.REQUESTED, question?.trim(), context, signal)
        : await this.#consult(
            turn,
            AdvisorTrigger.REQUESTED,
            question?.trim() ?? "",
            context ?? "",
            JSON.stringify([turn.turnId, question?.trim(), context?.trim()]),
            signal,
          );

      if (!turn.active || turn.cancelled || signal?.aborted) return result("The advisor consultation was stopped.");

      if (!item || item.content.case !== "advisorConsultation")
        return result("There is no plan or change available to review. You can ask a question with relevant context.");

      return result(
        item.content.value.error || item.content.value.advice || "The advisor is unavailable.",
        item.status !== ItemStatus.COMPLETED,
      );
    } catch {
      return result("The advisor could not complete the consultation.");
    }
  }

  cancel(threadId: string, turnId?: string): void {
    this.#runner.cancel(threadId, turnId);
    const turn = this.#turns.get(threadId);

    if (turn && (!turnId || turn.turnId === turnId)) {
      turn.cancelled = true;
      turn.active = false;
    }
  }

  close(): Promise<void> {
    this.#closing = true;

    for (const threadId of this.#turns.keys()) this.cancel(threadId);

    return this.#runner.close();
  }

  #planReady(turn: AdvisorTurn): void {
    if (!turn.spec.advisor?.automaticReview || !turn.plan || turn.files.hasChanges) return;
    const plan = turn.plan;
    const previous = turn.planReview ?? Promise.resolve();

    turn.planReview = previous
      .then(async () => {
        if (turn.plan === plan && !turn.files.hasChanges)
          await this.#standardReview(turn, "plan", AdvisorTrigger.PLAN_REVIEW);
      })
      .catch(() => {});
  }

  async #reviewFinished(turn: AdvisorTurn): Promise<void> {
    await turn.planReview;

    if (turn.files.hasPatch && this.#allowed(turn))
      await this.#standardReview(turn, "changes", AdvisorTrigger.DIFF_REVIEW);
  }

  async #standardReview(
    turn: AdvisorTurn,
    review: Review,
    trigger: AdvisorTrigger,
    focus = "",
    context = "",
    signal?: AbortSignal,
  ) {
    if (!this.#allowed(turn) || signal?.aborted) return;

    const artifact =
      review === "plan" ? { summary: compactAdvisorText(turn.plan, 800), material: turn.plan } : turn.files.snapshot();

    const material = compactAdvisorText([artifact.material, context].filter(Boolean).join("\n\n"));

    if (!material.trim()) return;
    const question = focus || (review === "plan" ? "Review the proposed plan." : "Review the completed changes.");
    const identity = JSON.stringify([review, material, focus, context.trim()]);

    return this.#consult(
      turn,
      trigger,
      question,
      material,
      identity,
      signal,
      trigger === AdvisorTrigger.REQUESTED ? undefined : artifact.summary,
    );
  }

  #consult(
    turn: AdvisorTurn,
    trigger: AdvisorTrigger,
    question: string,
    material: string,
    identity: string,
    signal?: AbortSignal,
    subject?: string,
  ) {
    const { threadId, advisor } = turn.spec;

    if (!advisor || !this.#allowed(turn) || signal?.aborted) return;
    const safeQuestion = this.#redact(threadId, question);
    const safeMaterial = this.#redact(threadId, material);

    return this.#runner.consult(
      {
        threadId,
        turnId: turn.turnId,
        advisor,
        trigger,
        identity: this.#redact(threadId, identity),
        question: safeQuestion,
        subject: subject && this.#redact(threadId, subject),
        goal: this.#redact(threadId, turn.goal),
        material: safeMaterial,
      },
      signal,
    );
  }

  #redact(threadId: string, text: string): string {
    return threadSecretOutputGuard(threadId).redact(text);
  }

  #allowed({ spec, turnId, cancelled }: AdvisorTurn): boolean {
    const { threadId } = spec;
    const { state } = this.ctx;

    return (
      !cancelled &&
      !this.#closing &&
      !state.closing &&
      !state.shuttingDown &&
      !state.closedThreads.has(threadId) &&
      !state.rewindingThreads.has(threadId) &&
      !state.unloadingThreads.has(threadId) &&
      !state.options.runtime.runSync(Journal.use((j) => j.hasProjectSecretTurn(threadId, turnId)))
    );
  }
}
