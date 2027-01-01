import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAppearance } from "../../state/appearance";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { MascotAvatar } from "./BotAvatar";
import { botStarters, type BotStarter } from "./bot-starters";

export function BotRolePicker({ current, choose }: { current?: BotStarter; choose: (starter: BotStarter) => void }) {
  const c = useColors();
  const { tipsEnabled } = useAppearance();

  return (
    <>
      <DiscoveryHint
        stage={2}
        text={
          current?.slug === "personal"
            ? "Choose Personal assistant to plan your day."
            : "Choose a role to see the instructions you can edit."
        }
      />
      <Text accessibilityRole="header" style={[styles.heading, { color: c.text }]}>
        What should your bot do?
      </Text>
      <View>
        {botStarters.map((starter) => {
          const selected = current === starter;

          const example = tipsEnabled
            ? starter.slug === "custom"
              ? "Start with your own instructions."
              : starter.examples[0]
            : undefined;

          return (
            <Pressable
              key={starter.slug}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={starter.label}
              accessibilityHint={example}
              onPress={() => choose(starter)}
              style={({ pressed }) => [
                styles.row,
                layout.role,
                { borderColor: c.line, backgroundColor: pressed ? c.pressed : "transparent" },
              ]}
            >
              <MascotAvatar id={starter.slug} shape={starter.shape} color={starter.color} alive={false} />
              <View style={layout.content}>
                <Text style={[styles.label, { color: c.text }]}>{starter.label}</Text>
                {example && <Text style={[styles.meta, { color: c.muted }]}>{example}</Text>}
              </View>
              <Icon name={selected ? "check" : "chevron-right"} color={selected ? c.accent : c.icon} />
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

const layout = StyleSheet.create({
  role: { minHeight: 64, paddingVertical: 12, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  content: { flex: 1, gap: 2 },
});
