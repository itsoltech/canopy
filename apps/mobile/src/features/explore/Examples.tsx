import type { IconName } from "@canopy/ui/icons";
import type { ExploreTask } from "@canopy/client-state/discovery/catalog";
import { findTask } from "@canopy/client-state/discovery/catalog";
import { Pressable, Text, View } from "react-native";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";

export const starters = examplesById(["email", "compare-documents", "prepare-meeting"]);

export function examplesById(ids: readonly string[]) {
  return ids.flatMap((id) => findTask(id) ?? []);
}

export function ChoiceRow({
  title,
  icon,
  onPress,
  detail,
}: {
  title: string;
  icon?: IconName;
  onPress: () => void;
  detail?: string;
}) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        styles.divider,
        {
          borderBottomColor: c.line,
          paddingVertical: 12,
          minHeight: 50,
          gap: 12,
          backgroundColor: pressed ? c.pressed : "transparent",
        },
      ]}
    >
      {icon && <Icon name={icon} size={19} color={c.icon} />}
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[styles.label, { color: c.text }]}>{title}</Text>
        {detail && <Text style={[styles.meta, { color: c.muted }]}>{detail}</Text>}
      </View>
      <Icon name="chevron-right" color={c.faint} />
    </Pressable>
  );
}

export function Examples({
  items,
  title,
  select,
}: {
  items: readonly ExploreTask[];
  title?: string;
  select: (task: ExploreTask) => void;
}) {
  const c = useColors();

  if (!items.length) return null;

  return (
    <View>
      {title && (
        <Text accessibilityRole="header" style={[styles.heading, { color: c.text, paddingTop: 6, paddingBottom: 4 }]}>
          {title}
        </Text>
      )}
      {items.map((item) => (
        <ChoiceRow key={item.id} icon={item.icon} title={item.title} onPress={() => select(item)} />
      ))}
    </View>
  );
}

export function Sample({ message, result }: { message: string; result?: string }) {
  const c = useColors();

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 5 }}>
        <Text style={[styles.meta, { color: c.muted }]}>{result ? "Example request" : "Your request"}</Text>
        <Text selectable style={[styles.body, { color: c.text }]}>
          {message}
        </Text>
      </View>
      {result && (
        <View style={{ backgroundColor: c.control, padding: 16, borderRadius: 12, gap: 6 }}>
          <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
            Sample result
          </Text>
          <Text selectable style={[styles.body, { color: c.text }]}>
            {result}
          </Text>
        </View>
      )}
    </View>
  );
}
