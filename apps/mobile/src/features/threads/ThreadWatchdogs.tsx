import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { watchdogStatusLabel, watchdogTitle, watchdogTriggerSummary } from "@canopy/domain/process-watchdog";
import { useSession } from "../../state/session";
import { StatusDot } from "../../ui/Badge";
import { IconButton } from "../../ui/Button";
import { Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { ThreadPanelSection } from "./ThreadPanelSection";

export function WatchdogRow({
  watchdog,
  threadId,
  disabled,
  compact = false,
}: {
  watchdog: ui.ProcessWatchdog;
  threadId: string;
  disabled: boolean;
  compact?: boolean;
}) {
  const { client } = useSession();
  const c = useColors();
  const type = useTypography();
  const [expanded, setExpanded] = useState(compact);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = watchdog.status === "active";
  const title = watchdogTitle(watchdog);
  const triggerText = watchdogTriggerSummary(watchdog);

  async function cancel() {
    if (!client || busy || disabled) return;
    setBusy(true);
    setError("");

    try {
      await client.api.cancelWatchdog({ threadId, watchdogId: watchdog.id });
    } catch {
      setError(
        watchdog.targetKind === "command"
          ? "Could not stop the watchdog. Check the connection, then retry."
          : "Could not cancel the watchdog. Check the connection, then retry.",
      );
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 6 }}>
      <View style={[styles.row, { alignItems: "center", gap: 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          style={[styles.row, { flex: 1, minWidth: 0, gap: 8 }]}
        >
          {active ? (
            <StatusDot tone="emerald" active />
          ) : (
            <Icon name={watchdog.status === "failed" ? "exclamation-circle" : "eye-slash"} size={14} color={c.muted} />
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={expanded && watchdog.label.trim() ? undefined : 1}
              style={[styles.body, { color: c.text, fontFamily: font.medium }]}
            >
              {title}
            </Text>
            <Text numberOfLines={expanded ? undefined : 1} style={[styles.meta, { color: c.muted }]}>
              {triggerText}
              {!active
                ? ` · ${watchdogStatusLabel(watchdog)}`
                : watchdog.maxTriggers > 1
                  ? ` · ${watchdog.triggerCount}/${watchdog.maxTriggers}`
                  : ""}
              {watchdog.pid ? ` · PID ${watchdog.pid}` : ""}
            </Text>
          </View>
        </Pressable>
        {active && (
          <IconButton
            icon="stop"
            label={
              busy
                ? watchdog.targetKind === "command"
                  ? "Stopping…"
                  : "Cancelling…"
                : watchdog.targetKind === "command"
                  ? "Stop watchdog"
                  : "Cancel watchdog"
            }
            size="sm"
            busy={busy}
            disabled={disabled}
            onPress={() => void cancel()}
          />
        )}
      </View>
      {error ? <Notice error>{error}</Notice> : null}
      {expanded && (
        <View style={{ gap: 4, paddingLeft: 22 }}>
          {watchdog.command ? (
            <Text selectable style={[type.mono, { color: c.soft }]}>
              {watchdog.command}
            </Text>
          ) : null}
          {watchdog.lastMatchedLine ? (
            <Text selectable style={[styles.meta, { color: c.soft }]}>
              Matched: {watchdog.lastMatchedLine}
            </Text>
          ) : null}
          {watchdog.outputTail.trim() ? (
            <View style={{ backgroundColor: c.well, borderRadius: 8, padding: 8 }}>
              <Text selectable style={[type.mono, { color: c.soft }]}>
                {watchdog.outputTail.trimEnd().split("\n").slice(-8).join("\n")}
              </Text>
            </View>
          ) : (
            <Text style={[styles.meta, { color: c.muted }]}>No output yet</Text>
          )}
        </View>
      )}
    </View>
  );
}

export function ThreadWatchdogs({
  threadId,
  watchdogs,
  disabled,
}: {
  threadId: string;
  watchdogs: readonly ui.ProcessWatchdog[];
  disabled: boolean;
}) {
  if (!watchdogs.length) return null;

  return (
    <ThreadPanelSection title="Watchdogs">
      <View style={{ gap: 10 }}>
        {watchdogs.map((watchdog) => (
          <WatchdogRow key={watchdog.id} watchdog={watchdog} threadId={threadId} disabled={disabled} />
        ))}
      </View>
    </ThreadPanelSection>
  );
}
