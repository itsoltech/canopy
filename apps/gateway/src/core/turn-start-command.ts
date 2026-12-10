import { create } from "@bufbuild/protobuf";
import { CommandSchema, type ThreadSpec } from "@canopy/contracts";
import { DEFAULT_BUS_LIMITS } from "@canopy/domain";
import { advisorFollowupPrompt } from "../store/advisor-followup.ts";
import { sandboxCommandThread } from "../store/thread-sandbox.ts";
import { storedShellResult } from "../store/shell-input.ts";
import { permissionModeOf, type TurnRow } from "../store/index.ts";
import { mentionsFromJson } from "../store/mentions.ts";
import type { queuedTurnSettings } from "./turn-start-settings.ts";

function queuedTurnInput(turn: TurnRow, userId: string) {
  if (turn.trigger === "advisor_review") return { text: advisorFollowupPrompt(turn.input.advisorReportOnly) };

  return {
    text: turn.input.text ?? "",
    shellCommand: turn.input.shellCommand,
    shellInputId: turn.input.shellInputId ?? "",
    shellResult: storedShellResult(turn.input.shellResult),
    authorUserId: turn.trigger === "recovery" || turn.input.roomDelegatingBotId ? "" : userId,
    authorAgentId: turn.input.roomDelegatingBotId ?? "",
    mentions: mentionsFromJson(turn.input.delivered),
    attachments: (turn.input.attachments ?? []).map((a) => ({
      attachmentId: a.id,
      sha256: a.sha256,
      sizeBytes: BigInt(a.sizeBytes),
      mimeType: a.mimeType,
      name: a.name,
      path: a.path,
      kind: a.kind,
    })),
  };
}

export function startTurnCommand(
  spec: ThreadSpec,
  turn: TurnRow,
  userId: string,
  priorContext: string,
  { model, effort, serviceTier, permissionMode }: ReturnType<typeof queuedTurnSettings>,
) {
  return create(CommandSchema, {
    kind: {
      case: "startTurn",
      value: {
        ...sandboxCommandThread(spec),
        turnId: turn.id,
        priorContext,
        advisorReviewDelivery:
          turn.trigger === "advisor_review"
            ? { review: turn.input.advisorReview }
            : (turn.hops ?? 0) < DEFAULT_BUS_LIMITS.maxHops
              ? {}
              : undefined,
        input: queuedTurnInput(turn, userId),
        model,
        effort,
        serviceTier,
        permissionMode: permissionModeOf(permissionMode),
      },
    },
  });
}
