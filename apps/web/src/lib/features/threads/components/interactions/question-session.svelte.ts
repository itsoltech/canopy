import { composeQuestionAnswers, type QuestionContent } from "@canopy/client-state/question-answers";
import type { Mention, ui } from "@canopy/contracts";
import type { AttachmentLimits, UserAnswer } from "@canopy/domain";
import { currentAnswer, parseQuestions, type Question } from "@canopy/domain/questions";
import { AttachmentDraft } from "#lib/features/attachments/draft.svelte.ts";
import { browserQuestion } from "#lib/features/preview/browser-control.svelte.ts";
import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
import { answerInteraction } from "../../api.ts";

class QuestionDraft {
  text = $state("");
  mentions = $state.raw<Mention[]>([]);
  labels = $state<string[]>([]);
  response: UserAnswer | undefined;
  readonly quoteKey = crypto.randomUUID();
  readonly files?: AttachmentDraft;

  constructor(
    readonly question: Question,
    limits: () => AttachmentLimits,
    allowFiles: boolean,
  ) {
    if (allowFiles && !question.secret) this.files = new AttachmentDraft(limits);
  }

  get quotes() {
    return useQuoteDrafts().list(this.quoteKey);
  }

  get answer() {
    if (this.files?.blocker) return undefined;

    return currentAnswer(
      this.question,
      this.labels,
      this.text,
      Boolean(this.files?.attached.length || this.quotes.length),
    );
  }

  content(): QuestionContent {
    return {
      text: this.text,
      mentions: this.files?.wire(this.mentions) ?? this.mentions,
      quotes: this.quotes,
      attachments: this.files?.attached.flatMap((file) => (file.attachment ? [file.attachment] : [])) ?? [],
    };
  }

  dispose() {
    this.text = "";
    this.mentions = [];
    this.labels = [];
    this.response = undefined;
    this.files?.clear();
    useQuoteDrafts().clear(this.quoteKey);
  }
}

/** Drafts belong to the set, so Back, collapse and messaging never discard an answer. */
export class QuestionSession {
  readonly interaction: ui.Interaction;
  readonly questions;
  readonly browserHandoff;
  readonly drafts;
  step = $state(0);
  collapsed = $state(false);
  messaging = $state(false);
  busy = $state(false);
  done = $state(false);
  expired = $state(false);
  error = $state("");

  constructor(
    interaction: ui.Interaction,
    limits: () => AttachmentLimits,
    private readonly send = answerInteraction,
  ) {
    this.interaction = interaction;
    this.browserHandoff = browserQuestion(interaction.requestJson);
    this.questions = parseQuestions(interaction.requestJson);
    this.drafts = this.questions.map(
      (q) => new QuestionDraft(q, limits, !this.browserHandoff && interaction.answerAttachments),
    );
  }

  get draft() {
    return this.drafts[this.step]!;
  }

  get question() {
    return this.draft.question;
  }

  select(label: string) {
    const draft = this.draft;
    draft.labels =
      draft.question.kind === "multiple_choice"
        ? draft.labels.includes(label)
          ? draft.labels.filter((l) => l !== label)
          : [...draft.labels, label]
        : [label];
  }

  back() {
    if (this.busy || this.step === 0) return;
    this.error = "";
    this.step--;
  }

  async submit(skip = false) {
    if (this.busy || this.expired || this.done || this.browserHandoff) return;
    const answer = skip ? { id: this.question.id, kind: "skipped" as const } : this.draft.answer;

    if (!answer) return;
    this.draft.response = answer;
    this.error = "";

    if (this.step === this.questions.length - 1) return this.finish();

    // Validate the expanded quote text while the editor that needs correcting is still visible.
    try {
      this.payload(false);
      this.step++;
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  private payload(skipAll: boolean) {
    const answers = this.drafts.map(({ question, response }, index): UserAnswer =>
      !skipAll && index <= this.step && response ? response : { id: question.id, kind: "skipped" },
    );

    const content = Object.fromEntries(
      this.drafts
        .filter((draft, index) => answers[index]?.kind === "text" && !draft.question.secret)
        .map((draft) => [draft.question.id, draft.content()] as const),
    );

    return composeQuestionAnswers(this.interaction, this.questions, answers, content);
  }

  async finish(skipAll = false, dismissed = false) {
    if (this.busy || this.expired || this.done || (this.browserHandoff && !dismissed)) return;

    this.busy = true;
    this.error = "";

    try {
      await this.send(this.interaction.requestId, dismissed ? { cancelled: true } : this.payload(skipAll));
      this.done = true;
      this.dispose();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);

      if (this.error === "This request expired.") {
        this.expired = true;
        this.dispose();
      } else if (
        this.error.endsWith("was already sent with another message") ||
        this.error.startsWith("unknown attachment") ||
        this.error === "attachment not found"
      )
        this.error = "A file is no longer available. Remove it and attach it again.";
      else if (this.error.startsWith("the attachments are"))
        this.error = "The files exceed the size limit. Remove some files and try again.";
    } finally {
      this.busy = false;
    }
  }

  dispose() {
    for (const draft of this.drafts) draft.dispose();
  }
}
