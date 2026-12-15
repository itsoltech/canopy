import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { Tone } from "@canopy/domain/status-look";
import type { Connection } from "../../state/stream";
import { useOverviewStream } from "../../state/overview-bus";
import { useOverview } from "../../state/overview";
import { StatusDot } from "../../ui/Badge";
import { Swap } from "../../ui/MotionViews";
import { Button } from "../../ui/Button";
import { Overlay } from "../../ui/Overlay";
import { SheetDragArea } from "../../ui/SheetDragArea";
import { font, useColors, useTypography } from "../../ui/theme";
import { ConnectionRoutes } from "./ConnectionRoutes";
import { useSession } from "../../state/session";
import { useRouteStatus } from "../../state/route-status";
import { hasTailscaleFailure } from "../../api/tailscale-hint";
import { OpenTailscale } from "./OpenTailscale";
import { departureLabel, useGatewayDeparture } from "../../state/gateway-departure";
import { GatewayUpdateNotice } from "./GatewayUpdateNotice";
import { ConnectionActivity } from "./ConnectionActivity";
import { ConnectionNotice } from "./ConnectionNotice";

export interface StreamState {
  readonly connection: Connection;
  readonly retry: () => void;
  readonly loadFromScratch?: () => void;
  readonly issue?: string | undefined;
  readonly detail?: string | undefined;
  readonly retrying?: boolean | undefined;
  readonly retryAt?: number | undefined;
}

const looks: Record<Connection, { tone: Tone; label: string; description: string }> = {
  live: { tone: "emerald", label: "Connected", description: "Live updates are on." },
  connecting: { tone: "amber", label: "Connecting…", description: "Canopy is connecting to the gateway." },
  syncing: { tone: "amber", label: "Syncing…", description: "Canopy is catching up on changes." },
  reconnecting: {
    tone: "amber",
    label: "Reconnecting…",
    description: "The connection dropped. Canopy reconnects automatically.",
  },
  unavailable: {
    tone: "rose",
    label: "Gateway unavailable",
    description: "The gateway is not responding. Canopy shows the last known state and keeps retrying.",
  },
  error: {
    tone: "rose",
    label: "Gateway unavailable",
    description: "The gateway refused the connection. Retry, or pair this phone again.",
  },
  offline: {
    tone: "neutral",
    label: "Offline",
    description: "This phone has no network. Canopy reconnects when it returns.",
  },
  paused: { tone: "neutral", label: "Paused", description: "Updates resume when Canopy is in the foreground." },
};

const tailscaleLook = {
  description: "Tailscale on this phone may be off or stuck. Turn it off and on in the Tailscale app, then reconnect.",
} as const;

function useConnectionLook(connection: Connection) {
  const routes = useRouteStatus();
  const departure = useGatewayDeparture();

  if (departure.planned && connection !== "offline" && connection !== "paused")
    return {
      ...looks.reconnecting,
      label: departure.value?.state === "updating" && connection === "live" ? "Updating…" : "Restarting…",
    };

  const look = looks[connection];

  if (!["connecting", "reconnecting", "unavailable"].includes(connection)) return look;

  if (routes.active && connection === "unavailable")
    return {
      ...look,
      description: "The secure connection succeeded, but live updates stopped. Check the gateway and reconnect.",
    };

  if (hasTailscaleFailure(routes)) return { ...look, ...tailscaleLook };

  if (!routes.active && routes.lastRace?.some((route) => route.outcome === "pin"))
    return {
      ...look,
      description:
        "A certificate differs from the one saved at pairing. Check the gateway address before reconnecting.",
    };

  if (!routes.active && routes.routes.length && routes.routes.every((route) => route.kind === "LAN"))
    return {
      ...look,
      description: "This phone only has local addresses. Join the gateway’s network or enter an address you can reach.",
    };

  return look;
}

/** Available outside the router too, while the paired gateway awaits migration confirmation. */
export function ShowConnection() {
  const stream = useOverviewStream();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button title="Show connection details" onPress={() => setOpen(true)} />
      <ConnectionDetails stream={stream} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The gateway connection in the sidebar footer. A tap shows what happened and a retry. */
export function ConnectionStatus({ stream, compact }: { stream: StreamState; compact: boolean }) {
  const c = useColors();
  const type = useTypography();
  const [open, setOpen] = useState(false);
  const look = useConnectionLook(stream.connection);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${look.label}. Show connection details`}
        accessibilityLiveRegion="polite"
        onPress={() => setOpen(true)}
        hitSlop={compact ? 6 : { top: 12, bottom: 12 }}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          maxWidth: "100%",
          minWidth: 28,
          minHeight: compact ? 32 : undefined,
          gap: 8,
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 6,
          backgroundColor: pressed ? c.pressed : "transparent",
        })}
      >
        <StatusDot
          tone={look.tone}
          active={stream.connection === "reconnecting" || stream.connection === "connecting"}
        />
        {!compact && (
          <Swap value={look.label} style={{ flexShrink: 1 }}>
            <Text numberOfLines={1} style={[type.small, { color: c.muted }]}>
              {look.label}
            </Text>
          </Swap>
        )}
      </Pressable>
      <ConnectionDetails stream={stream} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The status sheet: the state in a sentence, the native code of the last failure and a manual retry. */
export function ConnectionDetails({
  stream,
  visible,
  onClose,
}: {
  stream: StreamState;
  visible: boolean;
  onClose: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const look = useConnectionLook(stream.connection);
  const down = stream.connection !== "live" && stream.connection !== "paused" && stream.connection !== "offline";
  const { reconnect } = useSession();
  const departure = useGatewayDeparture();
  const planned = departure.planned && stream.connection !== "offline";
  // The generic stream error describes a missing conversation, which does not apply to the overview.
  const issue = stream === useOverviewStream() ? undefined : stream.issue;
  const detail = stream.connection !== "live" && !planned ? stream.detail : undefined;

  return (
    <Overlay visible={visible} onClose={onClose} label="Connection">
      <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, gap: 12, flexShrink: 1 }}>
        <SheetDragArea style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <StatusDot tone={look.tone} active={stream.connection === "reconnecting"} />
          <Text
            accessibilityRole="header"
            style={[type.body, { fontFamily: font.semibold, color: c.text, flexShrink: 1 }]}
          >
            {planned && departure.value ? departureLabel(departure.value, down) : look.label}
          </Text>
        </SheetDragArea>
        <ConnectionRoutes>
          <View style={{ gap: 6 }}>
            <Text style={[type.small, { color: c.muted, minHeight: down ? type.small.lineHeight * 3 : undefined }]}>
              {planned ? "Canopy reconnects automatically during the restart." : issue || look.description}
            </Text>
            {(detail || down) && (
              <Text selectable style={[type.small, { color: c.muted, minHeight: type.small.lineHeight * 2 }]}>
                {detail ? `Last error: ${detail}` : ""}
              </Text>
            )}
            {down && <ConnectionActivity stream={stream} visible={visible} />}
          </View>
        </ConnectionRoutes>
        <View style={{ minHeight: 32, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
          <View style={{ flex: 1 }}>
            {down && look.description === tailscaleLook.description && !planned && <OpenTailscale />}
          </View>
          <Button title="Reconnect now" icon="arrow-path" size="sm" disabled={!down} onPress={reconnect} />
        </View>
      </View>
    </Overlay>
  );
}

/**
 * The strip under a screen header while live updates are not flowing (web: AppShell and the thread page). An
 * unresponsive gateway or a phone without network wins over a screen's own reconnect; a dropped screen stream shows
 * only when the gateway itself still answers. The notice opens the status sheet with the native code.
 */
export function ConnectionBanner({
  stream,
  showSyncing = false,
  children,
}: {
  stream?: StreamState;
  showSyncing?: boolean;
  children?: (noticeVisible: boolean) => ReactNode;
}) {
  const overview = useOverview().stream;
  const tailscale = hasTailscaleFailure(useRouteStatus());
  const departure = useGatewayDeparture();
  const [open, setOpen] = useState(false);
  const shown = banner(overview, stream, tailscale, showSyncing);
  const updateVisible = departure.visible && overview.connection !== "offline";

  return (
    <>
      {children?.(updateVisible || Boolean(shown))}
      <GatewayUpdateNotice />
      {shown &&
        !updateVisible &&
        (shown.action === "retry" ? (
          <ConnectionNotice
            title="Live updates stopped"
            description={shown.description}
            icon="exclamation-circle"
            tone="error"
            actions={
              <>
                <Button title="Retry" size="sm" variant="ghost" onPress={shown.stream.retry} />
                {shown.stream.loadFromScratch && (
                  <Button title="Load from scratch" size="sm" variant="ghost" onPress={shown.stream.loadFromScratch} />
                )}
              </>
            }
          />
        ) : (
          <ConnectionNotice {...shown.notice} onPress={() => setOpen(true)} />
        ))}
      <ConnectionDetails stream={shown?.stream ?? stream ?? overview} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

function banner(overview: StreamState, stream: StreamState | undefined, tailscale: boolean, showSyncing: boolean) {
  if (overview.connection === "offline")
    return {
      notice: {
        title: "You’re offline",
        description: "Updates resume when you’re back online.",
        icon: "signal-slash",
        tone: "warning",
      },
      stream: overview,
      action: "details",
    } as const;

  if (overview.connection === "error")
    return {
      notice: {
        title: "Gateway unavailable",
        description: "Check the connection details and retry.",
        icon: "signal-slash",
        tone: "error",
      },
      stream: overview,
      action: "details",
    } as const;

  if (overview.connection === "unavailable")
    return {
      notice: {
        title: "Gateway unavailable",
        description: tailscale ? "Check Tailscale on this phone." : "Check the routes or edit the gateway address.",
        icon: "signal-slash",
        tone: "warning",
      },
      stream: overview,
      action: "details",
    } as const;

  if (stream?.connection === "error" && stream.issue)
    return { description: stream.issue, stream, action: "retry" } as const;

  if (stream && (stream.connection === "reconnecting" || stream.connection === "unavailable"))
    return { notice: { title: "Reconnecting…", icon: "arrow-path" }, stream, action: "details" } as const;

  if (showSyncing && stream && (stream.connection === "connecting" || stream.connection === "syncing"))
    return {
      notice: { title: looks[stream.connection].label, icon: "arrow-path" },
      stream,
      action: "details",
    } as const;

  return undefined;
}
