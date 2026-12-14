import type { ui } from "@canopy/contracts";
import { isContinuationInput } from "@canopy/domain";
import type { ComposerPick } from "./composer-choices.ts";

/** Only a running turn can share its existing Codex session with background work. */
export function canStartThreadVoice(thread: ui.Thread) {
  return !thread.turnStarting && (thread.status === "running" || (thread.status === "idle" && !thread.backgroundTasks));
}

/** Voice uses the thread policy. Changing the draft cannot change a running turn's permissions. */
export function voicePermissionProblem(thread: ui.Thread, runningTurn: ui.Turn | undefined, draftMismatch: boolean) {
  if (runningTurn?.permissionMode && runningTurn.permissionMode !== thread.permissionMode)
    return "The thread and the current turn use different permissions. Start voice mode when this turn ends.";

  if (draftMismatch) return "Voice mode uses thread permissions. Choose the thread’s permission mode in the composer.";

  return undefined;
}

type VoiceMessage = Pick<ui.SendMessageRequest, "text" | "attachmentIds" | "mentions" | "quotes"> & ComposerPick;

/** Plain follow-ups use the current call. Release it for inputs that need a separate Codex turn. */
export function canSendDuringVoice(thread: ui.Thread, message: VoiceMessage) {
  return (
    !message.attachmentIds.length &&
    !message.mentions.length &&
    !message.quotes.length &&
    !message.text.startsWith("!") &&
    !isContinuationInput(message.text) &&
    (!message.permissionMode || message.permissionMode === thread.permissionMode) &&
    (!message.model || message.model === thread.model) &&
    (!message.serviceTier || message.serviceTier === (thread.serviceTier || "default"))
  );
}
