import { useEffect, useMemo, useLayoutEffect, useRef, useState, type RefObject } from "react";
import * as Crypto from "expo-crypto";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { suggestedReplyMessage, type ComposerPick } from "@canopy/client-state/composer-choices";
import { skillRequest } from "@canopy/client-state/discovery/thread-skill";
import { PermissionMode, ui } from "@canopy/contracts";
import type { ComposerConnection } from "@canopy/client-state/composer-connection";
import { useSession } from "../../state/session";
import { usePlayful } from "../playful/mode";
import { confirmMessage, uncertainDelivery } from "./pending-message";
import { withSentMessage } from "./sent-message";
import { switchRequest, type ThreadProvider } from "./provider-switch";

export interface ReplySendOptions {
  id: string;
  thread: ui.Thread | undefined;
  overrides: ComposerPick;
  target?: ThreadProvider;
  /** Latest eligible answer before checking the composer's pending provider selection. */
  replySourceId?: string;
  /** Source for replies that use the current composer selection. */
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
  const mode = usePlayful();
  const { client, session, expired } = useSession();
  const { replySourceId, connection, sendingRef, lifetime, setBusy, setWaiting, setError, setSnapshot } = options;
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
    if (!replySourceId) return;
    invalidIds.current.add(replySourceId);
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

  function submit(itemId: string, text: string, skill: boolean) {
    const source = skill ? replySourceId : options.sourceId;

    if (itemId !== source || invalidIds.current.has(itemId) || pending.current || sendingRef.current) return;

    const { thread, target, overrides } = options;

    if (!client || !connection.live || options.draftLocked() || !thread || thread.id !== options.id) return;
    const request = { threadId: thread.id, text, clientRequestId: Crypto.randomUUID() };

    invalidate();

    // Skill drafts are separate read-only messages, independent of the next composer turn.
    if (skill) {
      void deliver(
        create(ui.SendMessageRequestSchema, {
          ...request,
          permissionMode: PermissionMode.READ_ONLY,
          delivery: ui.MessageDelivery.QUEUE,
        }),
      );

      return;
    }

    const message = suggestedReplyMessage({ ...request, itemId, playfulMode: mode.enabled }, overrides);
    void deliver(target ? switchRequest(thread, target, message) : message);
  }

  const answerId =
    replySourceId && !(invalid.scope === scope && invalid.ids.has(replySourceId)) ? replySourceId : undefined;

  return {
    send: (itemId: string, text: string) => submit(itemId, text, false),
    draftSkill: (itemId: string, focus: string) =>
      submit(itemId, focus ? `${skillRequest}\n\nFocus on ${focus}` : skillRequest, true),
    invalidate,
    continueTurn: (request: ui.SwitchThreadProviderRequest) => {
      if (!pending.current && !sendingRef.current) void deliver(request);
    },
    answerId,
    activeId: options.sourceId === answerId ? answerId : undefined,
    unconfirmed: unconfirmed.scope === scope && unconfirmed.value,
    retry: () => {
      if (pending.current) void deliver(pending.current);
    },
  };
}

export function useReplyContext(
  replies: ReturnType<typeof useReplySuggestionSend>,
  replyDisabled: boolean,
  retryDisabled: boolean,
) {
  const current = useRef(replies);
  useLayoutEffect(() => {
    current.current = replies;
  }, [replies]);

  return useMemo(
    () => ({
      answerId: replyDisabled ? undefined : replies.answerId,
      activeId: replyDisabled ? undefined : replies.activeId,
      send: (itemId: string, text: string) => {
        if (!replyDisabled) current.current.send(itemId, text);
      },
      draftSkill: (itemId: string, focus: string) => {
        if (!replyDisabled) current.current.draftSkill(itemId, focus);
      },
      continueTurn: replyDisabled
        ? undefined
        : (request: ui.SwitchThreadProviderRequest) => current.current.continueTurn(request),
      unconfirmed: replies.unconfirmed,
      retry: () => current.current.retry(),
      retryDisabled,
    }),
    [replyDisabled, replies.answerId, replies.activeId, replies.unconfirmed, retryDisabled],
  );
}
