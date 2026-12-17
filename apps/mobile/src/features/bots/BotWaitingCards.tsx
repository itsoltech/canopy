import { Pressable, Text, View } from "react-native";
import type { bots } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography } from "../../ui/theme";
import { SettingsGroup } from "../settings/SettingsGroup";

export function BotWaitingCards({
  approvals,
  onReveal,
}: {
  approvals: readonly bots.BotApproval[];
  onReveal: (approvalId: string) => void;
}) {
  const c = useColors("settings");
  const type = useTypography();
  const waiting = approvals.filter((a) => a.status === "pending");

  if (!waiting.length) return null;

  return (
    <SettingsGroup title="Waiting for you">
      {waiting.map((card) => {
        const question = card.kind === "question";

        const title = question
          ? card.prompt
          : (card.prompt.split("\n", 1)[0] ?? "").replace(/^Needs approval · /, "") || "Approve an action";

        const origin = card.routineTitle || (card.threadId ? "Thread" : card.parked ? "Reminder" : "");
        const caption = [question ? "Question" : "Approval", origin].filter(Boolean).join(" · ");

        return (
          <Pressable
            key={card.id}
            accessibilityRole="button"
            accessibilityLabel={`${caption}, ${title}, Show in chat`}
            style={({ pressed }) => [styles.row, { minHeight: 48 }, pressed && { backgroundColor: c.pressed }]}
            onPress={() => onReveal(card.id)}
          >
            <Icon name={question ? "hand-raised" : "shield-exclamation"} color={c.warning} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={2} style={[type.chrome, { color: c.text }]}>
                {title}
              </Text>
              <Text numberOfLines={1} style={[type.meta, { color: c.muted }]}>
                {caption}
              </Text>
            </View>
            <Icon name="chevron-right" color={c.faint} />
          </Pressable>
        );
      })}
    </SettingsGroup>
  );
}
