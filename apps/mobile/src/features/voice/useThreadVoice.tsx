import { Alert } from "react-native";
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
  worker,
  state,
  message,
  creation,
  locked,
}: {
  thread?: ui.Thread;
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
  const mismatch = Boolean(permission && permission !== thread?.permissionMode);

  const available =
    !locked &&
    session.ready &&
    worker?.online &&
    !state.target &&
    thread?.status === "idle" &&
    !thread.turnStarting &&
    !thread.backgroundTasks;

  function button(retry = false) {
    if (!eligible || intent || session.active || thread?.status === "running") return null;

    return (
      <VoiceButton
        selectable={selectable}
        retry={retry}
        disabled={!available}
        start={() => {
          if (mismatch) {
            Alert.alert(
              "Voice mode uses thread permissions",
              "Choose the thread’s permission mode in the composer and try again.",
            );

            return;
          }

          session.start(selectable);
        }}
      />
    );
  }

  return {
    close: session.close,
    button: button(),
    bar: intent ? (
      <PendingVoice
        intent={intent}
        cancel={!emptyVoiceDraft(message) || mismatch || Boolean(state.target)}
        ready={available && creation?.threadId === thread?.id}
        start={() => session.start(selectable)}
      />
    ) : (
      <VoiceBar session={session} retry={button(true)} />
    ),
  };
}
