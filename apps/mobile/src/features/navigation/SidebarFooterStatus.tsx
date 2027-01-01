import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { sidebarUsageAccounts } from "@canopy/domain/sidebar-usage";
import { applyProviderLimits } from "@canopy/domain/provider-limit-display";
import { usageSummary, usageSummaryNotes } from "@canopy/domain/usage-summary";
import { useAppearance } from "../../state/appearance";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { Icon } from "../../ui/Icon";
import { useSettingsResource } from "../settings/resource";
import { styles, useColors } from "../../ui/theme";
import { useTimeLabel } from "../../ui/time";
import { ConnectionStatus, type StreamState } from "./ConnectionStatus";
import { UsageSummarySheet } from "./UsageSummarySheet";
import { usageColor } from "./usage-color";

const limitsWidth = 56;
const connectionWidth = 28;
const statusGap = 4;

export function SidebarFooterStatus({ workers, stream }: { workers: readonly ui.Worker[]; stream: StreamState }) {
  const c = useColors();
  const { user } = useAppearance();
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const [statusWidth, setStatusWidth] = useState(0);
  const minute = useTimeLabel((now) => String(Math.floor(now / 60_000)), true);
  const now = Number(minute) * 60_000;
  const accounts = useMemo(() => sidebarUsageAccounts(workers, now), [workers, now]);
  // Accounts the gateway read from proxies in use; reading the list never calls a proxy (web: SidebarUsage).
  const proxies = useSettingsResource("ListProxies", (api) => api.listProxies({}));

  const rawRows = useMemo(
    () => usageSummary(accounts, proxies.data?.proxies ?? [], now),
    [accounts, proxies.data, now],
  );

  const { rows, glance } = useMemo(
    () => applyProviderLimits(rawRows, user?.providerLimits, now),
    [rawRows, user?.providerLimits, now],
  );

  const notes = useMemo(() => usageSummaryNotes(proxies.data?.proxies ?? []), [proxies.data]);

  const usageProxies = useMemo(
    () => (proxies.data?.proxies ?? []).filter((proxy) => proxy.kind === "cliproxyapi" && proxy.usedBy.length),
    [proxies.data],
  );

  const label = `Show provider limits. ${[
    ...glance.map((item) => `${item.label}.`),
    ...(!glance.length && rows.length
      ? [`${rows.length} provider ${rows.length === 1 ? "limit" : "limits"} available.`]
      : []),
    ...notes.map((note) => note.text),
  ].join(" ")}`;

  const showLimits = glance.length > 0 || rows.length > 0 || usageProxies.length > 0;
  const limitsSpace = showLimits ? limitsWidth + statusGap : 0;
  const width = limitsSpace + connectionWidth;

  return (
    <View
      onLayout={(event) => setStatusWidth(event.nativeEvent.layout.width)}
      style={[
        styles.row,
        { minWidth: width, flexBasis: width, flexGrow: 1, flexShrink: 0, justifyContent: "flex-end", gap: statusGap },
      ]}
    >
      {showLimits && (
        <>
          <Pressable
            ref={anchor}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen(true)}
            style={({ pressed }) => ({
              width: limitsWidth,
              height: 44,
              flexShrink: 0,
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              borderRadius: 8,
              backgroundColor: pressed ? c.pressed : "transparent",
            })}
          >
            {glance.length === 0 && <Icon name={rows.length ? "bars-3" : "link"} color={c.muted} />}
            {glance.map((item) => (
              <View
                key={item.provider}
                style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: c.ring, overflow: "hidden" }}
              >
                <View
                  style={{
                    width: `${item.tone === "extra" ? 100 : (item.percentLeft ?? 0)}%`,
                    minWidth: 2,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: usageColor(item.tone, c),
                  }}
                />
                {item.tone === "extra" ? (
                  <View style={{ position: "absolute", left: 8, width: 2, height: 4, backgroundColor: c.sidebar }} />
                ) : null}
              </View>
            ))}
          </Pressable>
          <UsageSummarySheet
            anchor={anchor}
            open={open}
            onClose={() => setOpen(false)}
            rows={rows}
            notes={notes}
            now={now}
            allHidden={rawRows.length > 0 && rows.length === 0}
          />
        </>
      )}
      <View style={{ flexShrink: 1, minWidth: connectionWidth }}>
        <ConnectionStatus stream={stream} compact={statusWidth - limitsSpace < 128} />
      </View>
    </View>
  );
}
