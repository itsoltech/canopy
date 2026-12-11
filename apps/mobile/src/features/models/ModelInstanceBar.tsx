import { Keyboard, Pressable, ScrollView, Text, View } from "react-native";
import type { Provider } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { styles, useColors } from "../../ui/theme";

type Instance = { key: string; label: string; provider: Provider; agentId?: string | undefined };

export function ModelInstanceBar({
  instances,
  current,
  hasFavorites,
  onPick,
}: {
  instances: Instance[];
  current: string | undefined;
  hasFavorites: boolean;
  onPick: (key: string) => void;
}) {
  const c = useColors();

  const tabs = [
    ...(hasFavorites ? [{ key: "favorites", label: "Favorites", provider: undefined, agentId: undefined }] : []),
    ...instances,
  ];

  if (!tabs.length) return null;

  return (
    <View style={{ borderBottomWidth: 1, borderColor: c.rule }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={{ gap: 4, paddingHorizontal: 12, paddingBottom: 8 }}
      >
        {tabs.map((tab) => {
          const selected = current === tab.key;
          const duplicate = tabs.some((other) => other.provider === tab.provider && other.key !== tab.key);

          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected }}
              onPress={() => {
                Keyboard.dismiss();
                onPick(tab.key);
              }}
              style={({ pressed }) => [
                styles.row,
                {
                  minWidth: 44,
                  minHeight: 44,
                  maxWidth: 168,
                  paddingHorizontal: 10,
                  gap: 6,
                  justifyContent: "center",
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: selected ? c.brand : "transparent",
                  backgroundColor: pressed || selected ? c.inset : "transparent",
                },
              ]}
            >
              {tab.provider === undefined ? (
                <Icon name="star" color={selected ? c.accent : c.icon} />
              ) : (
                <ProviderIcon provider={tab.provider} agentId={tab.agentId} size={19} />
              )}
              {duplicate && (
                <Text numberOfLines={1} style={[styles.overlayMeta, { color: c.muted, flexShrink: 1 }]}>
                  {tab.label}
                </Text>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
