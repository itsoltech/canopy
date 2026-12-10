import { useLayoutEffect, useRef, useState } from "react";
import { equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { randomUUID } from "expo-crypto";
import { useSession } from "../../state/session";
import { postRoomMessage } from "./post-room-message";
import { sameRoomQuote, type RoomMessageDraft } from "./room-message";

interface Post {
  request: ui.PostBotRoomMessageRequest;
  draft: RoomMessageDraft;
}

export function useRoomDelivery(
  room: ui.BotRoom,
  writable: boolean,
  resolveEntry: (id: string) => ui.BotRoomEntry | undefined,
  onSent: (view: ui.BotRoomView) => void,
) {
  const { client, expired, online, active } = useSession();
  const scope = useRef<AbortController | null>(null);
  const available = !!client && online && active && !room.archived && writable;
  const inFlight = useRef<Post | undefined>(undefined);
  const edited = useRef<ui.PostBotRoomMessageRequest | undefined>(undefined);
  const [attempt, setAttempt] = useState<{ post: Post; sender: typeof client; pending: boolean; message: string }>();
  const sameEpoch = attempt?.post.request.expectedEpoch === room.epoch;
  const busy = !!attempt?.pending && attempt.sender === client && sameEpoch;
  const failed = busy ? undefined : attempt?.post;
  const quoted = failed?.draft.quote;
  const staleQuote = !!quoted && !sameRoomQuote(quoted, resolveEntry(quoted.id));
  const canRetry = !!failed && available && sameEpoch && !staleQuote;

  useLayoutEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    inFlight.current = edited.current = undefined;

    return () => controller.abort();
  }, [client, room.id, room.epoch, room.archived]);

  function post(input: Post) {
    const signal = scope.current?.signal;
    const source = input.draft.quote;

    if (
      !client ||
      !available ||
      !signal ||
      signal.aborted ||
      inFlight.current ||
      input.request.roomId !== room.id ||
      input.request.expectedEpoch !== room.epoch ||
      (source && !sameRoomQuote(source, resolveEntry(source.id)))
    )
      return false;
    inFlight.current = input;
    setAttempt({ post: input, sender: client, pending: true, message: "" });
    void postRoomMessage(client.domains.bots, input.request, source, signal)
      .then(
        (view) => {
          if (signal.aborted) return;
          setAttempt(undefined);
          onSent(view);
        },
        (cause) => {
          if (signal.aborted) return;
          const error = ConnectError.from(cause);

          if (error.code === Code.Unauthenticated) {
            void expired(client);

            return;
          }

          setAttempt({
            post: input,
            sender: client,
            pending: false,
            message:
              error.code === Code.InvalidArgument
                ? error.rawMessage
                : "Could not confirm delivery. Retry this message.",
          });
        },
      )
      .finally(() => {
        if (!signal.aborted) inFlight.current = undefined;
      });

    return true;
  }

  return {
    busy,
    failed,
    error: !sameEpoch
      ? "Group membership or history changed. Edit your message before sending it again."
      : staleQuote
        ? "This quote changed or is unavailable. Edit your message to review it."
        : attempt?.message,
    available,
    canRetry,
    send(request: ui.PostBotRoomMessageRequest, draft: RoomMessageDraft) {
      if (attempt) return false;
      const before = edited.current;

      const same =
        before &&
        equals(ui.PostBotRoomMessageRequestSchema, before, { ...request, clientRequestId: before.clientRequestId });

      const sent = post({ request: same ? before : { ...request, clientRequestId: randomUUID() }, draft });

      if (sent) edited.current = undefined;

      return sent;
    },
    retry() {
      if (canRetry) post(failed);
    },
    edit() {
      if (!failed) return;
      edited.current = failed.request;
      setAttempt(undefined);

      return failed;
    },
    discard() {
      if (!busy) setAttempt(undefined);
    },
  };
}
