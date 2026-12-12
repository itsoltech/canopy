import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";
import type { ApprovalAnswer } from "./components/ApprovalCard.svelte";

export function questionAnswer(question: bots.BotApproval, option: string) {
  const discard = option === "discard";

  const answer = option.startsWith("text:")
    ? option.slice(5)
    : (question.options[Number(option.replace("option:", ""))] ?? "");

  return create(bots.AnswerBotApprovalRequestSchema, {
    approvalId: question.id,
    approve: !discard,
    answer: discard ? "" : answer,
  });
}

export function approvalAnswer(id: string, choice: ApprovalAnswer) {
  return create(bots.AnswerBotApprovalRequestSchema, {
    approvalId: id,
    approve: choice.approve,
    answer: choice.approve ? "" : (choice.edited ?? ""),
    ruleOptionId: choice.approve ? choice.ruleOptionId : undefined,
  });
}

export async function answerCard(request: bots.AnswerBotApprovalRequest) {
  const body = await requestJson(
    "POST",
    `/api/bot-approvals/${encodeURIComponent(request.approvalId)}`,
    encode(bots.AnswerBotApprovalRequestSchema, request),
  );

  return decode(bots.AnswerBotApprovalResponseSchema, body).approval;
}
