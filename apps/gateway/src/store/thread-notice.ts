import type { JsonValue } from "@bufbuild/protobuf";
import { Predicate } from "effect";
import { isJsonArray, isJsonObject, noticePreview, safeFailureDetail } from "@canopy/domain";
import type { NoticeInteractionColumns, ThreadRow } from "./rows.ts";

const text = (value: JsonValue | undefined) => (Predicate.isString(value) ? value : "");

/** What a pending request asks, in the request shapes the interaction cards read (questions.ts, PermissionRequest). */
export function interactionNoticeText(interaction: NoticeInteractionColumns): string {
  const outer = isJsonObject(interaction.request) ? interaction.request : {};
  const input = outer["input"];
  const request = isJsonObject(input) ? input : outer;

  if (interaction.kind === "permission")
    return text(request["reason"]) || text(request["description"]) || text(request["command"]) || interaction.tool;
  const questions = request["questions"];
  const first = isJsonArray(questions) ? questions[0] : undefined;

  return (isJsonObject(first) ? text(first["question"]) : "") || text(request["question"]) || text(request["message"]);
}

/**
 * The thread's notification fields (ui.Thread 1000+): only threads with something to notify about carry a preview,
 * so the overview stays small. Previews are plain text without markdown or credentials (noticePreview).
 */
export function threadNotice(row: ThreadRow) {
  const interaction = row.notice_interaction;
  const turn = row.unseen_turn;
  const noticeResultSeq = BigInt(turn?.notice_seq ?? 0);
  const resultPreview = turn?.message || (turn?.status === "failed" && turn.error ? safeFailureDetail(turn.error) : "");

  return {
    unseenResult: turn?.status ?? "",
    noticePreview: noticePreview(
      interaction?.count ? interactionNoticeText(interaction) : noticeResultSeq ? resultPreview : "",
    ),
    noticeResultSeq,
    noticeInteractionCount: interaction?.count ?? (row.notice_waiting_input ? 1 : 0),
    noticeInteractionId: interaction?.count ? interaction.id : "",
    noticeInteractionKind: interaction?.kind ?? "",
    interruptedByUser: turn?.status === "interrupted" && turn.interrupt_source === "user",
  };
}
