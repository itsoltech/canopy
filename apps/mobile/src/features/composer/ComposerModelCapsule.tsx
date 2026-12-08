import { Pressable, Text, View } from "react-native";
import type { Provider } from "@canopy/contracts";
import { compactModelName } from "@canopy/domain/model-name";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { Skeleton } from "../../ui/Skeleton";
import { font, styles, useColors } from "../../ui/theme";

export interface ComposerModel {
  name?: string | undefined;
  profile?: string | undefined;
  provider?: Provider | undefined;
  agentId?: string | undefined;
  accessibilityName?: string | undefined;
  loading?: boolean | undefined;
  speed?: { value: string; label: string } | undefined;
}

export function ComposerModelCapsule({
  model,
  disabled = false,
  iconOnly = false,
  onPress,
}: {
  model: ComposerModel;
  disabled?: boolean;
  /** Only the provider mark, for a single-line toolbar that also shows context use. */
  iconOnly?: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const { name, profile, provider, agentId, accessibilityName, loading, speed } = model;

  const label = name
    ? `Choose model, ${accessibilityName ?? (profile ? `${profile}, ${name}` : name)}`
    : "Choose a model";

  const title = name ? [profile, compactModelName(name)].filter(Boolean).join(" · ") : label;

  return (
    <Skeleton loading={loading} style={{ maxWidth: "100%", minWidth: 44, flexShrink: 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        accessibilityHint={speed ? `Speed: ${speed.label}.` : undefined}
        disabled={disabled}
        hitSlop={{ top: 6, bottom: 6 }}
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          {
            minHeight: 36,
            width: iconOnly ? 36 : loading ? 128 : undefined,
            justifyContent: iconOnly ? "center" : undefined,
            paddingHorizontal: iconOnly ? 0 : 8,
            gap: 5,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: c.ring,
            backgroundColor: pressed ? c.inset : c.recess,
          },
        ]}
      >
        {provider ? (
          <ProviderIcon provider={provider} agentId={agentId} size={15} />
        ) : (
          <Icon name="cpu-chip" size={14} color={c.muted} />
        )}
        {!iconOnly && (
          <Text numberOfLines={1} style={[styles.meta, { fontFamily: font.medium, color: c.text, flexShrink: 1 }]}>
            {title}
          </Text>
        )}
        {speed && (
          <View
            pointerEvents="none"
            style={{ position: "absolute", top: -3, right: 2, borderRadius: 8, padding: 1, backgroundColor: c.recess }}
          >
            <Icon name={speed.value === "ultrafast" ? "bolt-double" : "bolt"} size={12} color={c.accent} />
          </View>
        )}
      </Pressable>
    </Skeleton>
  );
}
