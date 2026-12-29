import type { ComposerModelSelection } from "@canopy/client-state/composer-choices";
import type { Client } from "@connectrpc/connect";
import { composeQuestionAnswers, type QuestionContent } from "@canopy/client-state/question-answers";
import { InteractionKind, type ui } from "@canopy/contracts";
import { parseObject } from "@canopy/domain/json";
import type { UserAnswer } from "@canopy/domain";
import { parseQuestions } from "@canopy/domain/questions";

export function browserQuestion(interaction: ui.Interaction) {
  return (
    interaction.kind === InteractionKind.QUESTION && parseObject(interaction.requestJson)["browser_handoff"] === true
  );
}

/** Use the same parser and provider-specific wire answers as the web question panel. */
export function mobileQuestions(interaction: ui.Interaction) {
  return interaction.kind === InteractionKind.QUESTION ? parseQuestions(interaction.requestJson) : [];
}

export function answerQuestions(
  api: Client<typeof ui.GatewayService>,
  interaction: ui.Interaction,
  answers: readonly UserAnswer[],
  dismissed = false,
  content: Readonly<Record<string, QuestionContent>> = {},
  selection?: ComposerModelSelection,
) {
  if (browserQuestion(interaction) && !dismissed) throw new Error("Return control in Browser Preview.");

  return api.answerInteraction(
    {
      requestId: interaction.requestId,
      answerSelection: interaction.asynchronous && !dismissed ? selection : undefined,
      ...(dismissed
        ? { cancelled: true }
        : composeQuestionAnswers(interaction, mobileQuestions(interaction), answers, content)),
    },
    { timeoutMs: 20_000 },
  );
}
