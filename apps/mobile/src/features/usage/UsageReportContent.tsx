import { usageContext } from "@canopy/client-state/playful";
import { PlayfulQuote } from "../playful/PlayfulQuote";
import { useBriefLine } from "../playful/mode";
import { Text, View } from "react-native";
import {
  count,
  metricValue,
  shortCount,
  totalTokens,
  type UsageAmounts,
  type UsageData,
  type UsageView,
} from "@canopy/domain/usage-report";
import { AnimatedNumber } from "../../ui/AnimatedNumber";
import { EmptyState, Notice } from "../../ui/components";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { UsageBreakdown, type UsageGroup } from "./UsageBreakdown";
import { UsageChart } from "./UsageChart";
import { UsageSources } from "./UsageSources";

const costNotice = "Usage costs may include estimates and may differ from your bill.";

export function UsageReportContent({
  data,
  view,
  group,
  onGroupChange,
}: {
  data: UsageData;
  view: UsageView;
  group: UsageGroup;
  onGroupChange: (group: UsageGroup) => void;
}) {
  return (
    <>
      {data.totals.reports === 0n ? (
        <EmptyState title="No usage recorded" description="Choose a different period or provider." />
      ) : (
        <>
          <UsageTotals totals={data.totals} view={view} />
          <UsageChart days={data.days} providers={data.providers} view={view} />
          <UsageBreakdown data={data} view={view} selected={group} onChange={onGroupChange} />
        </>
      )}
      <UsageSources computers={data.computers} />
    </>
  );
}

function UsageTotals({ totals, view }: { totals: UsageAmounts; view: UsageView }) {
  const c = useColors();
  const type = useTypography();

  const aside = useBriefLine(usageContext(view, totalTokens(totals)));

  const counters = [
    { label: "Input", value: totals.input },
    { label: "Output", value: totals.output },
    { label: "Cache read", value: totals.cacheRead },
    { label: "Cache write", value: totals.cacheWrite },
    { label: "Reasoning", value: totals.reasoning },
  ];

  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={[type.body, { fontFamily: font.semibold, color: c.text }]}>
          {view === "cost" ? "Total cost" : "Total tokens"}
        </Text>
        <View style={[styles.row, { gap: 12 }]}>
          <View style={{ maxWidth: "100%" }}>
            <AnimatedNumber
              key={view}
              value={metricValue(totals, view)}
              amount={view === "cost" ? totals.effectiveCost : totalTokens(totals)}
              selectable
              style={[styles.title, { color: c.text }]}
            />
          </View>
          {aside ? <PlayfulQuote kind="usage" text={aside} wrap /> : null}
        </View>
        {view === "cost" &&
          (totals.unknownEffectiveCostReports > 0n ? (
            <AnimatedNumber
              accessibilityLiveRegion="polite"
              value={count(totals.unknownEffectiveCostReports)}
              amount={totals.unknownEffectiveCostReports}
              prefix={`${costNotice} `}
              suffix={
                totals.unknownEffectiveCostReports === 1n
                  ? " report lacks a complete cost."
                  : " reports lack a complete cost."
              }
              style={[type.small, { color: c.muted }]}
            />
          ) : (
            <Notice>{costNotice}</Notice>
          ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {counters.map(({ label, value }) => (
          <View
            key={label}
            style={{ flexBasis: 116, flexGrow: 1, gap: 4, padding: 10, borderRadius: 8, backgroundColor: c.recess }}
          >
            <Text style={[type.small, { color: c.muted }]}>{label}</Text>
            <AnimatedNumber
              value={shortCount(value)}
              amount={value}
              selectable
              style={[type.body, { color: c.text }]}
            />
          </View>
        ))}
      </View>
      <Notice>Cache reads and writes count as input. Reasoning counts as output.</Notice>
    </View>
  );
}
