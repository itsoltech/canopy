import { useMemo } from "react";
import { Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { count } from "@canopy/domain/usage-report";
import {
  activityCalendar,
  activityDate,
  activityDuration,
  activityNumber,
  metrics,
} from "@canopy/client-state/owner-activity";
import { AnimatedNumber } from "../../ui/AnimatedNumber";
import { Notice } from "../../ui/components";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { ActivityMosaic } from "./ActivityMosaic";

export function ActivityReport({ report }: { report: ui.GetOwnerActivityResponse }) {
  const c = useColors();
  const type = useTypography();
  const calendar = useMemo(() => activityCalendar(report.days, "turns"), [report.days]);

  const counts = [
    { label: "Active days", value: activityNumber.format(calendar.activeDays), amount: calendar.activeDays },
    { label: "Longest streak", value: activityDuration.format(calendar.longestStreak), amount: calendar.longestStreak },
  ];

  return (
    <>
      <View style={{ gap: 12 }}>
        <Text
          accessibilityRole="header"
          style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
        >
          Last 365 days · UTC
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 12 }}>
          {metrics.map(({ key, label }) => {
            const amount = report.totals?.[key] ?? 0n;
            const value = count(amount);

            return (
              <View
                key={key}
                accessible
                accessibilityLabel={`${label}: ${value}`}
                style={{ width: "33.333%", paddingRight: 8, gap: 2 }}
              >
                <AnimatedNumber
                  value={value}
                  amount={amount}
                  style={[
                    type.body,
                    weightedFont(type.body.fontFamily, "semibold"),
                    {
                      color: c.text,
                      fontSize: type.body.fontSize + 4,
                      lineHeight: type.body.lineHeight + 4,
                    },
                  ]}
                />
                <Text style={[type.small, { color: c.muted }]}>{label}</Text>
              </View>
            );
          })}
        </View>
      </View>
      <ActivityMosaic calendar={calendar} />
      <ActivityValues values={counts} />
      {report.trackingSince && (report.days[0]?.day ?? report.trackingSince) < report.trackingSince && (
        <Notice>History before {activityDate(report.trackingSince)} may be incomplete.</Notice>
      )}
    </>
  );
}

function ActivityValues({ values }: { values: { label: string; value: string; amount: number }[] }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 4 }}>
      {values.map(({ label, value, amount }) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}: ${value}`}
          style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}
        >
          <Text style={[type.small, { color: c.muted }]}>{label}</Text>
          <AnimatedNumber
            value={value}
            amount={amount}
            style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}
          />
        </View>
      ))}
    </View>
  );
}
