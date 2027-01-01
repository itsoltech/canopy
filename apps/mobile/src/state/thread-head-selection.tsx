import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { useSession } from "./session";
import { useStream } from "./stream";

interface HeadSelection {
  select: (ids: string) => void;
  legacy: boolean;
}

const Selection = createContext<HeadSelection | null>(null);

/** Only the selector and its small stream change when navigating. Children share the stable setter. */
export function ThreadHeadSelectionProvider({
  receive,
  fallback,
  children,
}: {
  receive: (heads: ui.ThreadHeads) => void;
  fallback: (ids: string) => void;
  children: ReactNode;
}) {
  const { client } = useSession();
  const [ids, select] = useState("");
  const [legacy, setLegacy] = useState(false);

  useStream(
    client && ids && !legacy
      ? async function* (signal) {
          try {
            yield* client.api.watchThreadHeads({ threadIds: ids.split(",") }, { signal });
          } catch (error) {
            if (signal.aborted) return;
            const code = ConnectError.from(error).code;

            if (code !== Code.Unimplemented && code !== Code.PermissionDenied && code !== Code.FailedPrecondition)
              throw error;
            setLegacy(true);
          }
        }
      : null,
    receive,
    `heads:${ids}`,
  );

  useEffect(() => {
    if (legacy) fallback(ids);
  }, [legacy, ids, fallback]);

  const selection = useMemo(() => ({ select, legacy }), [legacy]);

  return <Selection.Provider value={selection}>{children}</Selection.Provider>;
}

export function useOverviewHeadSelection() {
  const selection = useContext(Selection);

  if (!selection) throw new Error("Missing ThreadHeadSelectionProvider");

  return selection;
}
