import { useLayoutEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { confirm } from "../../ui/Confirm";

export type RoomControl = Pick<
  ui.ControlBotRoomRequest,
  "action" | "discussionId" | "assignmentId" | "leadBotId" | "materialId"
>;

const confirmations = new Map([
  [
    "reset",
    {
      label: "Reset group",
      description: "Current work stops and bots start with an empty history. You can still read earlier messages.",
    },
  ],
  [
    "archive",
    {
      label: "Archive group",
      description: "Current work stops. You can still read the group’s history in Archived chats.",
    },
  ],
  [
    "revoke_material",
    {
      label: "Revoke access",
      description: "Bots will lose access to this material. Anything already shared may remain in their replies.",
    },
  ],
]);

/** Retain the request ID across an uncertain delivery, scoped to this pairing, room and membership. */
export function useRoomControl(
  room: ui.BotRoom | undefined,
  apply: (view: ui.BotRoomView) => void,
  refresh: () => void,
) {
  const { client, expired, online, queries } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scope = useRef<AbortController | null>(null);
  const running = useRef(false);
  const requests = useRef(new Map<string, string>());

  useLayoutEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    running.current = false;
    requests.current.clear();
    setBusy(false);
    setError("");

    return () => controller.abort();
  }, [client, room?.id, room?.epoch, room?.archived]);

  function request(input: RoomControl) {
    const signal = scope.current?.signal;

    if (!room || room.archived || !client || !online || running.current || !signal || signal.aborted) return;
    const target = { roomId: room.id, expectedEpoch: room.epoch, ...input };

    const run = async () => {
      if (running.current || signal.aborted) return;
      running.current = true;
      setBusy(true);
      setError("");
      const key = JSON.stringify(target);
      const clientRequestId = requests.current.get(key) ?? randomUUID();
      requests.current.set(key, clientRequestId);

      try {
        const view = await client.domains.bots.controlBotRoom(
          { ...target, clientRequestId },
          { signal, timeoutMs: 20_000 },
        );

        if (signal.aborted) return;
        requests.current.delete(key);
        apply(view);
        queries.invalidate((name) => name.startsWith("ListBotRooms:"));
      } catch (cause) {
        if (signal.aborted) return;
        const problem = ConnectError.from(cause);

        if (problem.code === Code.Unauthenticated) {
          void expired(client);

          return;
        }

        setError(
          problem.code === Code.InvalidArgument
            ? problem.rawMessage
            : "Could not update this group. Check the connection and try again.",
        );
        refresh();
      } finally {
        if (!signal.aborted) {
          running.current = false;
          setBusy(false);
        }
      }
    };

    const prompt = confirmations.get(input.action);

    if (prompt)
      confirm({
        title: prompt.label + "?",
        description: prompt.description,
        confirm: prompt.label,
        action: () => void run(),
      });
    else void run();
  }

  return { request, error, busy };
}
