import { Pressable, Text } from "react-native";
import { router } from "expo-router";
import type { ApprovalView } from "@canopy/domain/bot-chat";
import { useColors, useTypography } from "../../ui/theme";

export function ApprovalRuleLink({
  botId,
  rule,
  inline = false,
}: {
  botId: string;
  rule: NonNullable<ApprovalView["allowedByRule"]>;
  inline?: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const open = () => router.push({ pathname: "/bot/[id]", params: { id: botId, rule: rule.id } });

  if (inline)
    return (
      <Text accessibilityRole="link" style={{ color: c.accent }} onPress={open}>
        Allowed by rule: {rule.label}
      </Text>
    );

  return (
    <Pressable
      accessibilityRole="link"
      onPress={open}
      style={({ pressed }) => [
        { minHeight: 44, paddingVertical: 6, justifyContent: "center" },
        pressed && { backgroundColor: c.pressed },
      ]}
    >
      <Text style={[type.meta, { color: c.accent, textDecorationLine: "underline" }]}>{rule.label}</Text>
    </Pressable>
  );
}
