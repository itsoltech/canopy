import { timestampMs } from "@bufbuild/protobuf/wkt";
import { InteractionKind, type Item, type bots, type ui } from "@canopy/contracts";
import { elevatedInputPermission, permissionSubject } from "@canopy/client-state/permission-request";
import { approvalView } from "@canopy/domain/bot-chat";
import { parseObject, str } from "@canopy/domain/json";
import { noticePreview } from "@canopy/domain/notice-preview";
import { parseQuestions } from "@canopy/domain/questions";
import type { routedMobileClient } from "../../api/routes";
import { firstHistoryPage } from "../../state/history-page";

export type Client = ReturnType<typeof routedMobileClient>;

export interface Source {
  key: string;
  kind: "bot" | "thread";
  id: string;
  name: string;
  origin: string;
  revision: string;
  available: boolean;
}

export const groups = ["Blocking work", "Starts a new run", "Optional questions"] as const;

export type Decision = {
  source: Source;
  key: string;
  group: (typeof groups)[number];
  label: string;
  summary: string;
  createdAt: number;
  expiresAt: number | undefined;
} & (
  | { kind: "thread"; interaction: ui.Interaction; related: Item | undefined }
  | { kind: "bot"; approval: bots.BotApproval }
);

export function compareDecisions(a: Decision, b: Decision) {
  return (
    groups.indexOf(a.group) - groups.indexOf(b.group) ||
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

function preview(interaction: ui.Interaction, related: Item | undefined) {
  if (interaction.kind === InteractionKind.QUESTION) {
    const first = parseQuestions(interaction.requestJson)[0];

    return { label: "Question", summary: first?.secret ? "Private question" : noticePreview(first?.question ?? "") };
  }

  const input = parseObject(interaction.requestJson);

  if (interaction.kind === InteractionKind.ELICITATION)
    return { label: "Form", summary: noticePreview(str(input["message"])) };
  const command = related?.content.case === "commandExecution" ? related.content.value.command : "";

  return {
    label: "Approval",
    summary:
      noticePreview(str(input["reason"]) || str(input["command"]) || command || str(input["description"])) ||
      permissionSubject(interaction.toolName, elevatedInputPermission(interaction)),
  };
}

/** Read the live requests only. A legacy history snapshot or offline mirror cannot authorize a form. */
export async function readDecisions(client: Client, source: Source, signal: AbortSignal): Promise<Decision[]> {
  const { id } = source;

  if (source.kind === "bot") {
    const { bot, pendingApprovals } = await client.domains.bots.getBot(
      { botId: id, includePendingApprovals: true },
      { signal, timeoutMs: 10000 },
    );

    if (!bot || bot.archived || bot.id !== id || !pendingApprovals) throw new Error("Missing bot requests");

    return pendingApprovals.approvals
      .filter((card) => card.botId === id && card.status === "pending" && !card.threadId && !card.requestId)
      .map((approval) => ({
        kind: "bot",
        source,
        approval,
        key: `${source.key}:${approval.id}`,
        group: approval.parked ? "Starts a new run" : "Blocking work",
        label: approval.kind === "question" ? "Question" : "Approval",
        summary: noticePreview(
          approval.kind === "question"
            ? approval.questions[0]?.question || approval.prompt
            : approvalView(approval).action,
        ),
        ...timing(approval),
      }));
  }

  const { change, syncing } = await firstHistoryPage(
    (signal) => client.api.watchThread({ threadId: id, requestsOnly: true, pageSize: 1 }, { signal, timeoutMs: 10000 }),
    signal,
  );

  if (syncing || change.case !== "snapshot" || change.value.thread) throw new Error("Missing thread requests");
  const items = new Map(change.value.items.map(({ item }) => [item?.itemId, item]));

  return change.value.interactions
    .filter((row) => row.threadId === id && row.status === "pending" && row.routedTo === "human")
    .map((interaction) => {
      const related =
        interaction.kind === InteractionKind.PERMISSION && interaction.itemId
          ? items.get(interaction.itemId)
          : undefined;

      return {
        kind: "thread",
        source,
        interaction,
        related,
        key: `${source.key}:${interaction.requestId}`,
        group: interaction.asynchronous ? "Optional questions" : "Blocking work",
        ...preview(interaction, related),
        ...timing(interaction),
      };
    });
}
