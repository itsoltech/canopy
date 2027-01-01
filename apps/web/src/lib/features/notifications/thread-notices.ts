import type { ui } from "@canopy/contracts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { threadNotificationTitle, type ThreadEvent } from "@canopy/domain/thread-notification";
import type { ToastTone } from "#lib/shared/ui/toast.svelte.ts";
import type { Notice } from "./deliver.ts";

const status: Record<ThreadEvent, { body: string; toast: string; tone: ToastTone }> = {
  completed: { body: "Finished", toast: "Thread completed", tone: "success" },
  failed: { body: "Failed", toast: "Thread failed", tone: "error" },
  stopped: { body: "Stopped", toast: "Thread stopped", tone: "info" },
  approval: { body: "Needs your approval", toast: "Thread needs your approval", tone: "info" },
  answer: { body: "Needs your answer", toast: "Thread needs your answer", tone: "info" },
};

/** The same event of a thread mirrored from a linked computer has the same key as on its home. */
export const baseId = (id: string) => id.split("~", 1)[0] ?? id;

/** Where the thread lives, so threads with similar titles stay apart: its project, and the computer if linked. */
function place(overview: OverviewState, thread: ui.Thread): string {
  const project = overview.project(thread.projectId);
  const name = project && project.kind !== "scratch" ? project.name : "";
  const machine = overview.machine(thread.nodeId);

  if (name && machine) return `${name} on ${machine}`;

  return name || machine || "";
}

export function threadNotice(overview: OverviewState, thread: ui.Thread, event: ThreadEvent): Notice {
  const title = threadNotificationTitle(thread);
  const where = place(overview, thread);
  const headline = where ? `${status[event].body} · ${where}` : status[event].body;

  const revision = event === "approval" || event === "answer" ? thread.noticeInteractionId : thread.noticeResultSeq;

  return {
    key: `thread:${baseId(thread.id)}:${event}:${revision || `${thread.lastSeq}:${thread.pendingInteractions}`}`,
    setting: "threadNotifications",
    path: `/threads/${encodeURIComponent(thread.id)}`,
    title,
    body: thread.noticePreview ? `${headline}\n${thread.noticePreview}` : headline,
    toast: status[event].toast,
    toastDescription: title,
    action: "Open thread",
    tone: status[event].tone,
  };
}
