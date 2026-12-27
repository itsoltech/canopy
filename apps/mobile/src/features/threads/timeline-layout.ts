import { useState } from "react";
import { Platform } from "react-native";
import { useAppearance } from "../../state/appearance";
import { useFollowingList } from "../../ui/useFollowingList";
import { compactThreadComposerHeight, threadComposerHeight } from "../composer/geometry";
import type { ThreadCreation } from "../new-thread/thread-creations";
import { hasInitialMessage } from "../new-thread/ThreadPreparationRow";
import type { TimelineRow } from "./timeline-entries";
import { ui } from "@canopy/contracts";

export function useThreadFollowing(job: ThreadCreation | undefined, turns: readonly ui.Turn[], hasDraft: boolean) {
  // Voice-only threads have no prompt to stage. Speech can arrive before any numbered turn.
  const prompt = job && hasInitialMessage(job) ? job : undefined;
  const initialTurn = Boolean(prompt && !turns.some((turn) => turn.ordinal > 1));
  // Keep the same scroll coordinates when the second turn arrives, even with the keyboard open.
  const [reserveInList] = useState(Platform.OS === "android" || initialTurn);

  const following = useFollowingList<TimelineRow>(
    reserveInList ? "row" : "native",
    hasDraft ? threadComposerHeight : compactThreadComposerHeight,
    prompt?.preparationAnchor?.distance,
  );

  return { following, prompt, initialTurn };
}

/** Inverted lists put the oldest edge at the top. A new first turn keeps its prompt there as work arrives. */
export function useThreadTimelineStyle(initial: boolean) {
  const { appearance } = useAppearance();

  const maxWidth =
    appearance.chatWidth === ui.ChatWidth.FULL ? undefined : appearance.chatWidth === ui.ChatWidth.WIDE ? 1024 : 768;

  return {
    maxWidth,
    paddingTop: 24,
    flexGrow: 1,
    gap: 0,
    justifyContent: initial ? ("flex-end" as const) : undefined,
  };
}
