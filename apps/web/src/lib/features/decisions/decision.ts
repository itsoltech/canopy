import { timestampMs } from "@bufbuild/protobuf/wkt";
import { bots, InteractionKind, ui, type Item } from "@canopy/contracts";
import { elevatedInputPermission, permissionSubject } from "@canopy/client-state/permission-request";
import { noticePreview } from "@canopy/domain";
import { approvalView } from "@canopy/domain/bot-chat";
import { parseQuestions } from "@canopy/domain/questions";
import { isSide } from "@canopy/domain/thread-tree";
import { requestJson } from "#lib/shared/http.ts";
import { parseObject, str } from "#lib/shared/json.ts";
import { decode } from "#lib/shared/wire.ts";

export type Source = { kind: "thread"; thread: ui.Thread } | { kind: "bot"; bot: bots.Bot };

export const groups = [
  { id: "blocked", label: "Blocking work" },
  { id: "parked", label: "Starts a new run" },
  { id: "optional", label: "Optional questions" },
] as const;

export type Decision = {
  key: string;
  group: (typeof groups)[number]["id"];
  summary: string;
  createdAt: number;
  expiresAt: number | undefined;
} & (
  | { kind: "thread"; thread: ui.Thread; interaction: ui.Interaction; related: Item | undefined }
  | { kind: "bot"; bot: bots.Bot; approval: bots.BotApproval }
);

export const sourcePath = (source: Source) =>
  source.kind === "thread"
    ? `/threads/${encodeURIComponent(source.thread.id)}`
    : `/bots/${encodeURIComponent(source.bot.id)}`;

export function sourceName(source: Source) {
  return source.kind === "thread" ? source.thread.title || "New thread" : source.bot.configuration?.name || "Bot";
}

export function sourceType(source: Source) {
  if (source.kind === "bot") return "Bot";

  return isSide(source.thread) ? "Side thread" : "Thread";
}

export function decisionKind(d: Decision) {
  if (d.kind === "bot") return d.approval.kind === "question" ? "Question" : "Approval";

  if (d.interaction.kind === InteractionKind.ELICITATION) return "Form";

  return d.interaction.kind === InteractionKind.QUESTION ? "Question" : "Approval";
}

const priority = (d: Decision) => groups.findIndex((g) => g.id === d.group);

export function compareDecisions(a: Decision, b: Decision) {
  return (
    priority(a) - priority(b) ||
    (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity) ||
    a.createdAt - b.createdAt ||
    a.key.localeCompare(b.key)
  );
}

function timing(row: ui.Interaction | bots.BotApproval) {
  return {
    createdAt: row.createdAt ? timestampMs(row.createdAt) : 0,
    expiresAt: row.expiresAt ? timestampMs(row.expiresAt) : undefined,
  };
}

function threadSummary(i: ui.Interaction, related: Item | undefined) {
  if (i.kind === InteractionKind.QUESTION) {
    const first = parseQuestions(i.requestJson)[0];

    return first?.secret ? "Private question" : noticePreview(first?.question ?? "") || "Question";
  }

  const input = parseObject(i.requestJson);

  if (i.kind === InteractionKind.ELICITATION) return noticePreview(str(input["message"])) || "Fill in a form";
  const command = related?.content.case === "commandExecution" ? related.content.value.command : "";

  return (
    noticePreview(str(input["reason"]) || str(input["command"]) || command || str(input["description"])) ||
    permissionSubject(i.toolName, elevatedInputPermission(i))
  );
}

/** The list preview is just a hint. Review the complete request in its original form. */
export async function readDecisions(source: Source, signal: AbortSignal): Promise<Decision[]> {
  const body = await requestJson("GET", `/api${sourcePath(source)}/requests`, undefined, 12000, signal);

  if (source.kind === "bot") {
    const { approvals } = decode(bots.PendingBotApprovalsSchema, body);

    return approvals.map((approval) => ({
      ...source,
      key: `bot:${approval.id}`,
      approval,
      group: approval.parked ? "parked" : "blocked",
      summary:
        approval.kind === "question"
          ? noticePreview(approval.questions[0]?.question || approval.prompt) || "Question"
          : noticePreview(approvalView(approval).action) || "Approval",
      ...timing(approval),
    }));
  }

  const snapshot = decode(ui.ThreadSnapshotSchema, body);
  const items = new Map(snapshot.items.map(({ item }) => [item?.itemId, item]));

  return snapshot.interactions.map((interaction) => {
    const related = items.get(interaction.itemId);

    return {
      ...source,
      key: `thread:${interaction.requestId}`,
      interaction,
      related,
      group: interaction.asynchronous ? "optional" : "blocked",
      summary: threadSummary(interaction, related),
      ...timing(interaction),
    };
  });
}
