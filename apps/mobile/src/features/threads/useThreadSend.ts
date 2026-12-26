import { useEffect, useRef, useState, type RefObject } from "react";
import { Keyboard } from "react-native";
import { Code, ConnectError } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import type { ComposerConnection } from "@canopy/client-state/composer-connection";
import { commitCommand } from "@canopy/client-state/playful";
import { showAside, usePlayful } from "../playful/mode";
import type { MobileComposerState } from "../drafts/store";
import { useSession } from "../../state/session";
import { withSentMessage } from "./sent-message";
import { confirmMessage, uncertainDelivery } from "./pending-message";
import { useReplySuggestionSend } from "./useReplySuggestionSend";
import type { useComposerSettings } from "./useComposerSettings";
import { switchRequest, type ThreadProvider } from "./provider-switch";
import { sandboxShellUnavailable, startsWithShellCommand } from "./sandbox";
import type { ThreadComposerBridge } from "./ThreadComposerDock";

async function checkpointMessage(
  draft: MobileComposerState,
  fields: MessageInitShape<typeof ui.SendMessageRequestSchema>,
  thread?: ui.Thread,
  target?: ThreadProvider,
) {
  const published = await draft.publishForSend();

  const message = create(ui.SendMessageRequestSchema, {
    ...fields,
    draftId: published?.id ?? "",
    draftRevision: published?.revision ?? 0n,
  });

  const change = target && thread ? switchRequest(thread, target, message) : undefined;
  await draft.beginSend(message, change);

  return { message, change };
}

/** The gateway refused the message; other failures leave delivery uncertain. */
function deliveryError(failure: ConnectError) {
  return uncertainDelivery(failure)
    ? "Could not confirm delivery. Retry with the same text to send it only once."
    : failure.rawMessage;
}

interface ThreadSendOptions {
  id: string;
  draft: MobileComposerState;
  bridge: RefObject<ThreadComposerBridge | null>;
  connection: ComposerConnection;
  thread: ui.Thread | undefined;
  settings: Pick<ReturnType<typeof useComposerSettings>, "canSteer" | "target" | "override" | "unavailable">;
  setSnapshot: (update: (previous: ui.ThreadSnapshot | undefined) => ui.ThreadSnapshot | undefined) => void;
  onSend: () => void;
  replySourceId?: string;
}

export function useThreadSend(options: ThreadSendOptions) {
  const mode = usePlayful();
  const { client, session, expired } = useSession();
  const { id, draft, bridge, connection, thread, settings, setSnapshot } = options;
  const { canSteer, target, override, unavailable } = settings;
  const sandboxBound = Boolean(thread?.sandboxProfile);
  const overrides = sandboxBound ? { ...override, permissionMode: undefined } : override;
  const switchBlocked = target && !thread?.canSwitchProvider;
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const controller = useRef(new AbortController());

  const replies = useReplySuggestionSend({
    ...options,
    sourceId: unavailable || switchBlocked ? undefined : options.replySourceId,
    overrides,
    target,
    sendingRef: sending,
    lifetime: controller,
    draftLocked: () => Boolean(draft.locked || draft.reconciling),
    setBusy,
    setWaiting,
    setError,
  });

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    sending.current = false;
    setBusy(false);

    return () => request.abort();
  }, [id, session?.deviceId]);

  async function send(delivery: ui.MessageDelivery) {
    const active = bridge.current;

    if (!active) return;
    const { message, quotes } = active;
    const { text: value, attachmentIds, mentions, quotes: sentQuotes } = message.outgoing();
    const pendingSend = draft.pendingSend;

    if (
      !client ||
      !connection.composerAvailable ||
      (switchBlocked && !pendingSend) ||
      (!value && !attachmentIds.length && !quotes.quotes.length) ||
      message.files.blocker ||
      draft.preparing ||
      replies.unconfirmed ||
      sending.current
    )
      return;

    if (sandboxBound && startsWithShellCommand(pendingSend?.text ?? value)) {
      setError(sandboxShellUnavailable);

      return;
    }

    const requestDelivery =
      sandboxBound || !canSteer || target || thread?.pendingProviderSelection ? ui.MessageDelivery.QUEUE : delivery;

    sending.current = true;
    replies.invalidate();
    setBusy(true);
    Keyboard.dismiss();
    options.onSend();
    setWaiting(!connection.live);
    setError("");

    const attempt = new AbortController();
    const view = controller.current;
    const signal = attempt.signal;
    const api = client.api;

    draft.pendingAbort = () => attempt.abort();
    draft.preparing = true;

    try {
      const { message: request, change } = pendingSend
        ? { message: pendingSend, change: draft.pendingSwitch }
        : await checkpointMessage(
            draft,
            {
              threadId: id,
              text: value,
              playfulMode: mode.enabled,
              delivery: requestDelivery,
              attachmentIds,
              mentions,
              quotes: sentQuotes,
              clientRequestId: draft.requestId,
              ...overrides,
            },
            thread,
            target,
          );

      const result = await confirmMessage(
        change ?? request,
        () => api,
        signal,
        () => setWaiting(true),
      );

      if (draft.requestId === request.clientRequestId) bridge.current?.message.clear();

      if (signal.aborted || view.signal.aborted) return;
      setSnapshot((snapshot) => withSentMessage(snapshot, result));
      bridge.current?.quotes.clear();

      if (result.deliveryNote) setError(result.deliveryNote);
      else if (commitCommand(request.text)) showAside(id, "commit", mode.line("commit"));
    } catch (e) {
      const canceled = signal.aborted || view.signal.aborted;

      if (!uncertainDelivery(e)) {
        const code = ConnectError.from(e).code;
        draft.cancelSend([Code.NotFound, Code.FailedPrecondition].includes(code));
      }

      if (ConnectError.from(e).code === Code.Unauthenticated) await expired();
      else if (!canceled) setError(deliveryError(ConnectError.from(e)));
    } finally {
      draft.preparing = false;
      draft.pendingAbort = undefined;
      draft.persist();
      void draft.reconcile(api);

      if (!view.signal.aborted) {
        sending.current = false;
        setBusy(false);
      }
    }
  }

  return { send, busy, waiting, error, setError, replies };
}
