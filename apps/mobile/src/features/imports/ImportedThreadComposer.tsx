import { useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import type { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { agentCliName, continueImportLabel } from "@canopy/domain/import-look";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useOpenSettingsSection } from "../settings/navigation";

/** History takes no turns; continue in a new thread with the gateway's summary. */
export function ImportedThreadComposer({
  thread,
  disabled,
  children,
}: {
  thread?: ui.Thread;
  disabled: boolean;
  children: ReactNode;
}) {
  return thread?.import?.mode === "history" ? <ImportHistory thread={thread} disabled={disabled} /> : children;
}

function ImportHistory({ thread, disabled }: { thread: ui.Thread; disabled: boolean }) {
  const openSettingsSection = useOpenSettingsSection();
  const { client, online } = useSession();
  const c = useColors();
  const starting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function continueHere() {
    if (!client || !online || disabled || starting.current) return;
    starting.current = true;
    setBusy(true);
    setError("");

    try {
      const next = await client.api.continueImportedThread({ threadId: thread.id }, { timeoutMs: 65_000 });

      if (!next.thread) throw new Error("Missing continued thread");
      router.push({ pathname: "/thread/[id]", params: { id: next.thread.id } });
    } catch (cause) {
      const error = ConnectError.from(cause);

      setError(
        error.code === Code.InvalidArgument || error.code === Code.FailedPrecondition
          ? error.rawMessage
          : "Could not start a new thread. Check the worker and try again.",
      );
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={{ padding: 12, gap: 12 }}>
      <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
        Imported from {agentCliName(thread.import?.agentCli ?? "")} as history
      </Text>
      <Notice>The new thread starts with an excerpt of this conversation.</Notice>
      {thread.import?.sourceBranch ? (
        <Text style={{ color: c.text }}>Branch at import: {thread.import.sourceBranch}</Text>
      ) : null}
      <Button
        title={continueImportLabel(thread.import)}
        variant="primary"
        busy={busy}
        disabled={disabled || !online}
        onPress={() => void continueHere()}
      />
      <Button title="Manage imports" onPress={() => openSettingsSection("import", { topic: "activity" })} />
      {error ? <Notice error>{error}</Notice> : null}
    </View>
  );
}
