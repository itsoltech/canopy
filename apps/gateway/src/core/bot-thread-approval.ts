import { create } from "@bufbuild/protobuf";
import { ui, bots } from "@canopy/contracts";
import { Invalid } from "../store/store.ts";
import type { GatewayCore } from "./core.ts";
import { botThreadConnectionEnabled, BOT_THREADS_DISCONNECTED } from "../store/module-access.ts";
import { coreAnswer } from "./core-interactions.ts";
import { coreState } from "./core-context.ts";
import { splitId } from "@canopy/domain/computers";

export async function answerBotThreadApproval(
  core: GatewayCore,
  request: bots.AnswerBotApprovalRequest,
  owner?: string,
) {
  const user = core[coreState].options.userId;

  if (request.botApprovalsOnly || !(await core[coreState].actions.run(botThreadConnectionEnabled(user))))
    throw new Invalid(BOT_THREADS_DISCONNECTED);

  if (splitId(request.approvalId).node) {
    if (request.ruleOptionId || request.answer) throw new Invalid("Open the thread for other responses.");

    const result = await core.linkedAgents.ui(
      "AnswerInteraction",
      create(ui.AnswerInteractionRequestSchema, {
        requestId: request.approvalId,
        allow: request.approve,
        botThreadAccess: true,
      }),
      ui.AnswerInteractionResponseSchema,
    );

    return create(bots.BotApprovalSchema, {
      id: request.approvalId,
      requestId: request.approvalId,
      threadId: result.interaction?.threadId ?? "",
      kind: "approval",
      status: result.interaction?.status === "allowed" ? "approved" : "discarded",
    });
  }

  const card = await core.bots.run((s) => s.threadApproval(user, request.approvalId));

  if (!card) return undefined;

  if (request.ruleOptionId || request.answer)
    throw new Invalid("Thread tool requests accept Allow once or Deny. Open the thread for other responses.");

  if (card.status !== "pending") return card;

  const answer = create(ui.AnswerInteractionRequestSchema, {
    requestId: card.requestId,
    allow: request.approve,
    botThreadAccess: true,
  });

  // Only the authenticated UI route can identify a human decision on the projected card.
  // Keep botThreadAccess so the store rechecks both modules inside the answer transaction.
  if (owner) await coreAnswer(core, { userId: owner, ownerCardId: card.requestId }, answer);
  else await core.answerInteraction(answer);

  return core.bots.run((s) => s.threadApproval(user, request.approvalId));
}
