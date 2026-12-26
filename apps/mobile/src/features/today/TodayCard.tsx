import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { todaySections, type TodaySection } from "@canopy/client-state/discovery/today-sections";
import { Badge } from "../../ui/Badge";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { toneColors } from "../../ui/tone";

// SectionList owns the individual cells so expanded lists can still recycle their rows.
export function CardCell({ first, last, children }: { first?: boolean; last?: boolean; children: ReactNode }) {
  const c = useColors();

  return (
    <View
      style={[
        layout.cell,
        { backgroundColor: c.surface, borderColor: c.ring },
        first && layout.top,
        last && layout.bottom,
      ]}
    >
      {children}
    </View>
  );
}

export function CardHeader({
  section,
  count,
  action,
  detail,
  empty,
}: {
  section: TodaySection;
  count: number;
  action?: ReactNode;
  detail?: ReactNode;
  empty: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const { title, icon, tone } = todaySections[section];
  const look = toneColors(tone, c);

  return (
    <CardCell first last={empty}>
      <View style={[styles.row, layout.heading]}>
        <View style={[styles.row, layout.title]} accessible accessibilityRole="header">
          <Icon name={icon} color={section === "attention" && !count ? c.icon : look.text} />
          <Text style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text, flexShrink: 1 }]}>
            {title}
          </Text>
          {count > 0 && <Badge tone={tone}>{count.toLocaleString()}</Badge>}
        </View>
        {action}
      </View>
      {detail && <View style={layout.detail}>{detail}</View>}
    </CardCell>
  );
}

const layout = StyleSheet.create({
  cell: { paddingHorizontal: 14, borderLeftWidth: 1, borderRightWidth: 1 },
  top: { marginTop: 16, borderTopLeftRadius: 12, borderTopRightRadius: 12, borderTopWidth: 1 },
  bottom: { borderBottomLeftRadius: 12, borderBottomRightRadius: 12, borderBottomWidth: 1 },
  heading: { flexWrap: "wrap", justifyContent: "space-between", rowGap: 0 },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: 144, minHeight: 48, paddingVertical: 8 },
  detail: { gap: 4, paddingBottom: 12 },
});
