import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { useOverviewSubagents } from "../../../state/overview-threads";
import { subagentsOf } from "@canopy/domain/subagents";
import { applyThread } from "../../../api/thread";
import { useThreadRequests } from "../questions/QuestionPanel";
import { useQueue } from "./useQueue";

/** What the thread's tray shows and edits: its subagents, requests and queue. */
export function useThreadTray({
  id,
  snapshot,
  setSnapshot,
  thread,
  canSteer = true,
}: {
  id: string;
  snapshot: ui.ThreadSnapshot | undefined;
  setSnapshot: (update: (previous: ui.ThreadSnapshot | undefined) => ui.ThreadSnapshot | undefined) => void;
  thread: ui.Thread | undefined;
  canSteer?: boolean;
}) {
  /** The queued message open in the editor. */
  const [editing, setEditing] = useState<ui.Turn>();
  // Every subagent's requests reach the parent; only working ones are listed in the tray.
  const subagents = useOverviewSubagents(id);
  const listed = subagents.filter((thread) => !thread.deletedAt);
  const interactions = snapshot?.interactions.filter((i) => i.status === "pending") ?? [];

  const queue = useQueue({
    threadId: id,
    turns: snapshot?.turns ?? [],
    steers: snapshot?.steers ?? [],
    canSteer: thread?.status === "running" && !thread.sandboxProfile && !thread.pendingProviderSelection && canSteer,
    apply: (update, before) =>
      setSnapshot((current) => {
        if (before && current?.turns.find((turn) => !turn.inherited && turn.id === before.id) !== before)
          return current;

        return applyThread(current, update);
      }),
  });

  return {
    subagents: listed,
    activeSubagents: subagentsOf(subagents, id),
    interactions,
    requests: useThreadRequests(interactions, listed),
    queue,
    editing,
    setEditing,
  };
}
