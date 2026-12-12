import { useState, useRef } from "react";
import { Alert } from "react-native";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";

export const key = "ListSavedReplies";

export function useSavedReplies() {
  const { client, active, online } = useSession();

  return useSharedQuery(
    key,
    async (signal) => {
      if (!client) return null;

      try {
        return await client.api.listSavedReplies({}, { signal });
      } catch (error) {
        if (ConnectError.from(error).code === Code.Unimplemented) return null;
        throw error;
      }
    },
    Boolean(client && active && online),
    30_000,
  );
}

type Target = Pick<ui.SavedReply, "threadId" | "turnId" | "itemId">;

export function useSaveReply({ threadId, turnId, itemId }: Target, reviewed?: ui.SavedReply) {
  const { client, active, online, queries } = useSession();
  const [busy, setBusy] = useState(false);
  const lastTap = useRef(0);

  const save = async () => {
    if (!client || busy || Date.now() - lastTap.current < 400) return;
    lastTap.current = Date.now();
    setBusy(true);

    try {
      await client.api.setSavedReply({ threadId, turnId, itemId, saved: !reviewed, id: reviewed?.id ?? "" });
    } catch {
      Alert.alert("Could not confirm the change", "Check Review later and try again.");
    } finally {
      queries.invalidate(key);
      setBusy(false);
    }
  };

  return { busy, disabled: !active || !online || !client, onPress: save };
}
