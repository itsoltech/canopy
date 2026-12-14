import { canSendDuringVoice, canStartThreadVoice, voicePermissionProblem } from "@canopy/client-state/composer-voice";
import { Provider, type ui } from "@canopy/contracts";
import type { MessageDraft } from "../composer/useMessageDraft";
import type { ThreadCreation } from "../new-thread/thread-creations";
import type { useComposerSettings } from "../threads/useComposerSettings";
import { emptyVoiceDraft, PendingVoice, useVoiceIntent } from "./new-thread-voice";
import { canChooseVoice, useVoiceCall } from "./useVoiceCall";
import { VoiceBar } from "./VoiceBar";
import { VoiceButton } from "./VoiceButton";

export function useThreadVoice({
  thread,
  runningTurn,
  worker,
  state,
  message,
  creation,
  locked,
}: {
  thread?: ui.Thread;
  runningTurn?: ui.Turn;
  worker?: ui.Worker;
  state: ReturnType<typeof useComposerSettings>;
  message: MessageDraft;
  creation?: ThreadCreation;
  locked: boolean;
}) {
  const eligible =
    thread?.provider === Provider.CODEX &&
    thread.runtime === "worker" &&
    thread.workerId &&
    thread.providerThreadId &&
    !thread.pendingProviderSelection;

  const session = useVoiceCall("thread", eligible ? thread.id : undefined);
  const intent = useVoiceIntent(creation);
  const selectable = canChooseVoice(worker, thread?.providerProfileId);
  const permission = state.override.permissionMode;

  const reason =
    thread && voicePermissionProblem(thread, runningTurn, Boolean(permission && permission !== thread.permissionMode));

  const available =
    !locked && session.ready && worker?.online && !state.target && thread && canStartThreadVoice(thread);

  function button(retry = false) {
    if (!eligible || intent || session.active) return null;

    // The microphone fits beside Stop. A nonempty draft needs the full slot for Steer and Queue.
    if (!retry && thread.status === "running" && !emptyVoiceDraft(message)) return null;

    return (
      <VoiceButton selectable={selectable} retry={retry} disabled={!available} reason={reason} start={session.start} />
    );
  }

  return {
    beforeSend() {
      if (!session.active || !thread) return;
      const pending = message.persistent?.pendingSend;
      const switching = pending ? message.persistent?.pendingSwitch : state.target;
      const input = pending ?? { ...message.outgoing(), ...state.override };

      if (switching || !canSendDuringVoice(thread, input)) session.close();
    },
    button: button(),
    bar: intent ? (
      <PendingVoice
        intent={intent}
        cancel={!emptyVoiceDraft(message) || Boolean(reason || state.target)}
        ready={available && thread?.status === "idle" && creation?.threadId === thread.id}
        start={() => session.start(selectable)}
      />
    ) : (
      <VoiceBar session={session} retry={button(true)} />
    ),
  };
}
