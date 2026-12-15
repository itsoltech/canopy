import { useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { connectionReport, routeOutcome } from "../../api/route-diagnostics";
import { useRouteStatus } from "../../state/route-status";
import { Button } from "../../ui/Button";
import { GatewayAddress } from "./GatewayAddress";
import { ConnectionSpinner } from "./ConnectionActivity";
import { useColors, useTypography } from "../../ui/theme";

/** Compact route results stay behind Details; the copy includes full hosts and check timestamps. */
export function ConnectionRoutes({ children }: { children: ReactNode }) {
  const routes = useRouteStatus();
  const c = useColors();
  const type = useTypography();
  const [copied, setCopied] = useState("");

  const initial = routes.active ?? routes.routes[0]?.address ?? "";

  return (
    <View style={{ gap: 8, minHeight: 0, flexShrink: 1 }}>
      <ScrollView style={{ flexShrink: 1 }} stickyHeaderIndices={[1]}>
        {children}
        <View>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingVertical: 8,
              backgroundColor: c.overlay,
            }}
          >
            <Text style={[type.small, { color: c.text }]}>Routes</Text>
            <ConnectionSpinner active={routes.pending} />
          </View>
        </View>
        {routes.routes.map((route) => (
          <View key={route.address} style={{ gap: 2, paddingBottom: 12 }}>
            <Text selectable style={[type.small, { color: c.text }]}>
              {route.address === routes.manualAddress ? "Manual · " : ""}
              {route.kind} · {new URL(route.address).host}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text
                selectable
                numberOfLines={1}
                style={[type.small, { color: c.muted, fontVariant: ["tabular-nums"], flexShrink: 1 }]}
              >
                {route.address === routes.active ? "In use · " : ""}
                {routeOutcome(route)}
                {route.phase === "request" ? " · Request" : ""}
              </Text>
              <View accessibilityLabel={route.checking ? "Checking route" : undefined}>
                <ConnectionSpinner active={!!route.checking} />
              </View>
            </View>
          </View>
        ))}
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Button
          title="Copy details"
          size="sm"
          variant="ghost"
          onPress={() => {
            void Clipboard.setStringAsync(connectionReport(routes))
              .then(() => setCopied("Copied"))
              .catch(() => setCopied("Could not copy. Select the text to copy it."));
          }}
        />
        <Text numberOfLines={1} accessibilityLiveRegion="polite" style={[type.small, { color: c.muted, flex: 1 }]}>
          {copied}
        </Text>
        <GatewayAddress manual={routes.manualAddress} initial={initial} />
      </View>
    </View>
  );
}
