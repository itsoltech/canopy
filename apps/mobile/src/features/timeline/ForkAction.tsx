import { showAside, usePlayful } from "../playful/mode";
import { supportsSessionFork } from "@canopy/domain/harnesses";
import { useRef, useState } from "react";
import { Alert, type StyleProp, type ViewStyle } from "react-native";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useLayout } from "../../state/layout";
import { IconButton } from "../../ui/Button";
import { useTimelineDirectory, useTimelineThread } from "./directory";

/** Same CreateThread fork request and eligibility as the web. The gateway derives settings and enforces access. */
export function ForkAction({ turn, style }: { turn: ui.Turn; style?: StyleProp<ViewStyle> }) {
  const { client } = useSession();
  const directory = useTimelineDirectory();
  const layout = useLayout();
  const playful = usePlayful();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const thread = useTimelineThread(directory.currentId);

  const available =
    !directory.readOnly &&
    thread?.runtime === "worker" &&
    supportsSessionFork(thread.provider) &&
    thread.status !== "creating" &&
    !turn.rewindId &&
    !!turn.startedAt &&
    ["completed", "failed", "interrupted"].includes(turn.status);

  async function fork() {
    if (!client || pending.current) return;
    pending.current = true;
    setBusy(true);

    try {
      const result = await client.api.createThread({
        forkThreadId: directory.currentId,
        forkAtTurnId: turn.id,
        forkSelection: directory.forkSelection?.(),
      });

      if (!result.thread) throw new Error("Missing fork");
      layout.openThread(result.thread.id);
      showAside(result.thread.id, "fork", playful.line("fork"));
    } catch {
      Alert.alert("Could not fork the thread", "Check the home computer's connection, then try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return available ? (
    <IconButton
      icon="git-fork"
      label="Fork from here"
      size="sm"
      style={style}
      busy={busy}
      onPress={() => void fork()}
    />
  ) : null;
}
