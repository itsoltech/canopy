import type { Client } from "@connectrpc/connect";
import { InteractionKind, type ui } from "@canopy/contracts";
import { parseObject } from "@canopy/domain/json";
import type { UserAnswer } from "@canopy/domain";
import { encodeAnswers, parseQuestions } from "@canopy/domain/questions";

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
) {
  if (browserQuestion(interaction) && !dismissed) throw new Error("Return control in Browser Preview.");

  return api.answerInteraction(
    {
      requestId: interaction.requestId,
      ...(dismissed
        ? { cancelled: true }
        : {
            answerJson: encodeAnswers(interaction.toolName, mobileQuestions(interaction), answers),
          }),
    },
    { timeoutMs: 20_000 },
  );
}
