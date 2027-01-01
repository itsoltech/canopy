import { useRef } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { InteractionKind, type bots, type ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { ApprovalCard } from "../bots/ApprovalCard";
import { InteractionCard } from "../threads/InteractionCard";
import { QuestionForm } from "../threads/questions/QuestionForm";
import { useQuestionDraft } from "../threads/questions/useQuestionDraft";
import type { SubmitInteraction } from "../threads/useInteractionAnswer";
import type { Decision } from "./decision";

export type Outcome = "resolved" | "expired" | "closed";

function Questions({ interaction, submit }: { interaction: ui.Interaction; submit: SubmitInteraction }) {
  const draft = useQuestionDraft(interaction, [interaction.requestId], { sendInteraction: submit });

  return <QuestionForm interaction={interaction} draft={draft} />;
}

/** Only a confirmed answer retires a request locally. The original form keeps its draft on transport errors. */
export function DecisionForm({
  decision,
  onBusy,
  onSettled,
  onRefresh,
}: {
  decision: Decision;
  onBusy: (busy: boolean) => void;
  onSettled: (outcome: Outcome) => void;
  onRefresh: () => void;
}) {
  const { client, expired } = useSession();
  const sending = useRef(false);

  async function submit<T>(send: () => Promise<T>, outcome: (result: T) => Outcome) {
    if (sending.current) throw new Error("Already sending");

    if (decision.expiresAt !== undefined && decision.expiresAt <= Date.now()) {
      onSettled("expired");
      throw new Error("This request expired.");
    }

    sending.current = true;
    onBusy(true);

    try {
      const result = await send();
      onSettled(outcome(result));

      return result;
    } catch (error) {
      const { code, rawMessage } = ConnectError.from(error);

      if (code === Code.Unauthenticated) await expired(client);
      else if (rawMessage.includes("This request expired.")) onSettled("expired");
      else if (code === Code.NotFound || rawMessage.startsWith("interaction is already ")) onSettled("closed");
      else onRefresh();
      throw error;
    } finally {
      sending.current = false;
      onBusy(false);
    }
  }

  if (decision.kind === "thread") {
    const { interaction, related } = decision;

    const answer: SubmitInteraction = async (send) => {
      await submit(send, () => "resolved");
    };

    return interaction.kind === InteractionKind.QUESTION ? (
      <Questions interaction={interaction} submit={answer} />
    ) : (
      <InteractionCard interaction={interaction} related={related} singleRequest={answer} />
    );
  }

  async function reply(request: bots.AnswerBotApprovalRequest) {
    if (!client) throw new Error("Missing connection");

    return submit(
      () => client.domains.bots.answerBotApproval({ ...request, botApprovalsOnly: true }, { timeoutMs: 20000 }),
      ({ approval }) => {
        if (approval?.id !== request.approvalId) throw new Error("Missing decision");

        if (approval.status === "expired") return "expired";

        // An idempotent retry can return a different device's earlier decision.
        if (approval.status !== (request.approve ? "approved" : "discarded") || approval.answer !== request.answer)
          return "closed";

        return "resolved";
      },
    );
  }

  return <ApprovalCard singleRequest approval={decision.approval} onAnswer={reply} />;
}
