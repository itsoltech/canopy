<script lang="ts">
  import { type bots, InteractionKind } from "@canopy/contracts";
  import { approvalView, questionView } from "@canopy/domain/bot-chat";
  import { onDestroy, untrack } from "svelte";
  import { draftLimits } from "#lib/features/attachments/draft.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { answerCard, approvalAnswer, questionAnswer } from "#lib/features/bots/card-answer.ts";
  import ApprovalCard from "#lib/features/bots/components/ApprovalCard.svelte";
  import QuestionCard from "#lib/features/bots/components/QuestionCard.svelte";
  import { answerInteraction } from "#lib/features/threads/api.ts";
  import InteractionCard from "#lib/features/threads/components/interactions/InteractionCard.svelte";
  import QuestionForm from "#lib/features/threads/components/interactions/QuestionForm.svelte";
  import { QuestionSession } from "#lib/features/threads/components/interactions/question-session.svelte.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import type { Decision } from "./decision.ts";

  let {
    decision,
    onbusy,
    onsettled,
    onrefresh,
  }: {
    decision: Decision;
    onbusy: (busy: boolean) => void;
    onsettled: (result: "answered" | "expired" | "closed") => void;
    onrefresh: () => void;
  } = $props();

  let busy = $state(false);
  let error = $state("");
  const settings = useSettings();

  // The host keys this form by request, so replacements for the same id preserve its answers.
  const session = untrack(() =>
    decision.kind === "thread" && decision.interaction.kind === InteractionKind.QUESTION
      ? new QuestionSession(decision.interaction, draftLimits(settings), (id, body) =>
          send(() => answerInteraction(id, body)),
        )
      : undefined,
  );

  onDestroy(() => session?.dispose());

  async function send(submit: () => Promise<void | "closed" | "expired">) {
    if (busy) return;

    if (decision.expiresAt !== undefined && decision.expiresAt <= Date.now()) {
      onsettled("expired");

      return;
    }

    busy = true;
    onbusy(true);
    error = "";

    try {
      onsettled((await submit()) || "answered");
    } catch (cause) {
      if (cause instanceof HttpError && cause.message === "This request expired.") onsettled("expired");
      else if (
        cause instanceof HttpError &&
        ((cause.status === 404 && cause.message !== "attachment not found") ||
          /^interaction is already (allowed|declined|answered|cancelled)$/.test(cause.message))
      )
        onsettled("closed");
      else if (session && cause instanceof HttpError && [400, 404, 409].includes(cause.status)) throw cause;
      else {
        const message = "Couldn’t confirm your answer. Check the source before trying again.";
        onrefresh();

        if (decision.kind === "thread") throw new Error(message);
        error = message;
      }
    } finally {
      busy = false;
      onbusy(false);
    }
  }

  function reply(request: bots.AnswerBotApprovalRequest) {
    request.botApprovalsOnly = true;

    return send(async () => {
      const result = await answerCard(request);

      if (result?.id !== request.approvalId) throw new Error("Missing decision");

      // A repeated submission returns the stored decision, which may be another device's.
      if (result.status === "expired") return "expired";

      if (result.status !== (request.approve ? "approved" : "discarded") || result.answer !== request.answer)
        return "closed";

      return undefined;
    });
  }
</script>

<div inert={busy} class="grid min-w-0 grid-cols-1 gap-3 [--chat-bubble-width:100%]">
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if decision.kind === "thread"}
    {#if session}
      <QuestionForm {session} onreturned={() => onsettled("answered")} class="rounded-xl ring-1 ring-divider" />
    {:else}
      <InteractionCard
        singleRequest
        interaction={decision.interaction}
        related={decision.related}
        send={(id, body) => send(() => answerInteraction(id, body))}
      />
    {/if}
  {:else if decision.approval.kind === "question"}
    {@const card = decision.approval}
    <QuestionCard question={questionView(card)} onanswer={(option) => reply(questionAnswer(card, option))} />
  {:else}
    {@const card = decision.approval}
    <ApprovalCard
      approval={{ ...approvalView(card), ruleOptions: [] }}
      onanswer={(choice) => reply(approvalAnswer(card.id, choice))}
    />
  {/if}
</div>
