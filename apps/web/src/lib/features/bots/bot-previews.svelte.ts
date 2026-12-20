import { ui, type bots } from "@canopy/contracts";
import { parseObject, str } from "#lib/shared/json.ts";
import { decode } from "#lib/shared/wire.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import type { PreviewActivity } from "@canopy/client-state/thread-preview-activity";

export type BotPreview = PreviewActivity & { threadId: string };

/** The status and the picture must refer to the same live source. */
export function availablePreview(overview: OverviewState, preview: BotPreview) {
  const thread = overview.threads.get(preview.threadId);

  return (
    !thread?.archivedAt &&
    !thread?.deletedAt &&
    (!thread || thread.workerId === preview.activity.workerId) &&
    overview.worker(preview.activity.workerId)?.online
  );
}

// Frame data never enters the conversation, its cached checkpoint or chat history.
export class BotPreviews {
  active = $state.raw<BotPreview[]>([]);

  reset() {
    this.active = [];
  }

  retain(turns: bots.BotPreviewTurn[]) {
    const next = this.active.filter((p) =>
      turns.some((t) => t.threadId === p.threadId && t.turnId === p.activity.turnId),
    );

    if (next.length !== this.active.length) this.active = next;
  }

  receive(data: string, turns: bots.BotPreviewTurn[]) {
    const row = parseObject(data);
    const threadId = str(row["threadId"]);
    const turnId = str(row["turnId"]);

    if (!turns.some((t) => t.threadId === threadId && t.turnId === turnId)) return;
    const value = row["activity"];
    const activity = value && decode(ui.ThreadAutomationActivitySchema, value);
    const admissionId = str(row["admissionId"]);

    if (!activity || activity.turnId !== turnId || !admissionId) {
      this.active = this.active.filter((p) => p.threadId !== threadId);

      return;
    }

    const next = { threadId, activity, admissionId, settled: row["settled"] === true };
    const index = this.active.findIndex((p) => p.threadId === threadId);
    this.active = index < 0 ? [...this.active, next] : this.active.with(index, next);
  }
}
