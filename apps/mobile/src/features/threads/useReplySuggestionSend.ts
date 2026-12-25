import { useEffect, useRef, useState, type RefObject } from "react";
import * as Crypto from "expo-crypto";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { suggestedReplyMessage, type ComposerPick } from "@canopy/client-state/composer-choices";
import type { ComposerConnection } from "@canopy/client-state/composer-connection";
import { useSession } from "../../state/session";
import { confirmMessage, uncertainDelivery } from "./pending-message";
import { withSentMessage } from "./sent-message";
import { switchRequest, type ThreadProvider } from "./provider-switch";

export interface ReplySendOptions {
  id: string;
  thread: ui.Thread | undefined;
  overrides: ComposerPick;
  target?: ThreadProvider;
  sourceId?: string;
  connection: ComposerConnection;
  sendingRef: RefObject<boolean>;
  lifetime: RefObject<AbortController>;
  draftLocked: () => boolean;
  onSend: () => void;
  setBusy: (value: boolean) => void;
  setWaiting: (value: boolean) => void;
  setError: (value: string) => void;
  setSnapshot: (update: (previous: ui.ThreadSnapshot | undefined) => ui.ThreadSnapshot | undefined) => void;
}

/** Timeline actions own their immutable requests and leave the composer draft alone. */
export function useReplySuggestionSend(options: ReplySendOptions) {
  const { client, session, expired } = useSession();
  const { sourceId, connection, sendingRef, lifetime, setBusy, setWaiting, setError, setSnapshot } = options;
  const scope = `${session?.deviceId}:${options.id}`;
  const pending = useRef<ui.SendMessageRequest | ui.SwitchThreadProviderRequest | undefined>(undefined);
  const [unconfirmed, setUnconfirmed] = useState({ scope, value: false });
  const [invalid, setInvalid] = useState<{ scope: string; ids: ReadonlySet<string> }>({ scope, ids: new Set() });
  const invalidIds = useRef(new Set<string>());
  useEffect(() => {
    pending.current = undefined;
    invalidIds.current.clear();
  }, [scope]);

  function invalidate() {
    if (!sourceId) return;
    invalidIds.current.add(sourceId);
    setInvalid({ scope, ids: new Set(invalidIds.current) });
  }

  async function deliver(request: ui.SendMessageRequest | ui.SwitchThreadProviderRequest) {
    if (!client || sendingRef.current || !connection.live || options.draftLocked()) return;
    sendingRef.current = true;
    const view = lifetime.current;
    pending.current = request;
    setUnconfirmed({ scope, value: false });
    setBusy(true);
    setWaiting(false);
    setError("");
    options.onSend();

    try {
      const result = await confirmMessage(
        request,
        () => client.api,
        view.signal,
        () => setWaiting(true),
      );

      if (view.signal.aborted) return;
      pending.current = undefined;
      setSnapshot((snapshot) => withSentMessage(snapshot, result));

      if (result.deliveryNote) setError(result.deliveryNote);
    } catch (cause) {
      if (view.signal.aborted) return;

      if (uncertainDelivery(cause)) {
        setUnconfirmed({ scope, value: true });
        setError("Could not confirm delivery. Retry to check whether the message was sent.");
      } else {
        pending.current = undefined;
        const code = ConnectError.from(cause).code;

        if (code === Code.Unauthenticated) await expired();
        else
          setError(
            "continueTurnId" in request && request.continueTurnId
              ? ConnectError.from(cause).rawMessage
              : code === Code.FailedPrecondition
                ? "This reply is no longer available. Write a message to continue."
                : "Could not send this reply. Check the connection, then write a message.",
          );
      }
    } finally {
      if (!view.signal.aborted) {
        sendingRef.current = false;
        setBusy(false);
      }
    }
  }

  function send(itemId: string, text: string) {
    if (itemId !== sourceId || invalidIds.current.has(itemId) || pending.current || sendingRef.current) return;

    const { thread, target, overrides } = options;

    if (!client || !connection.live || options.draftLocked() || !thread || thread.id !== options.id) return;

    const message = suggestedReplyMessage(
      { threadId: thread.id, itemId, text, clientRequestId: Crypto.randomUUID() },
      overrides,
    );

    invalidate();
    void deliver(target ? switchRequest(thread, target, message) : message);
  }

  return {
    send,
    invalidate,
    continueTurn: (request: ui.SwitchThreadProviderRequest) => {
      if (!pending.current && !sendingRef.current) void deliver(request);
    },
    activeId: sourceId && !(invalid.scope === scope && invalid.ids.has(sourceId)) ? sourceId : undefined,
    unconfirmed: unconfirmed.scope === scope && unconfirmed.value,
    retry: () => {
      if (pending.current) void deliver(pending.current);
    },
  };
}
