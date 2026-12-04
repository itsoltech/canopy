import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import Svg, { G, Rect, Text as SvgText } from "react-native-svg";
import {
  activityCalendarBands,
  activityDate,
  type ActivityCalendar,
  type ActivityCalendarBand,
} from "@canopy/client-state/owner-activity";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";

const weekdays = ["Mon", "Wed", "Fri"];
const intensity = ["24", "3d", "5c", "80"];

export function ActivityMosaic({ calendar }: { calendar: ActivityCalendar }) {
  const c = useColors();
  const type = useTypography();
  const [width, setWidth] = useState(0);
  const bands = useMemo(() => activityCalendarBands(calendar, 2), [calendar]);
  const first = calendar.cells[0]?.day.day;
  const last = calendar.cells.at(-1)?.day.day;

  if (!first || !last) return null;
  const colors = [c.recess, ...intensity.map((opacity) => `${c.accent}${opacity}`)];

  return (
    <View style={{ gap: 12 }}>
      <View style={[styles.row, { flexWrap: "wrap", justifyContent: "space-between" }]}>
        <Text
          accessibilityRole="header"
          style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
        >
          Turns per day
        </Text>
        <View accessible accessibilityLabel="Activity intensity, from less to more" style={[styles.row, { gap: 4 }]}>
          <Text style={[type.meta, { color: c.muted }]}>Less</Text>
          {colors.map((color, level) => (
            <View key={level} style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: color }} />
          ))}
          <Text style={[type.meta, { color: c.muted }]}>More</Text>
        </View>
      </View>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Daily turns from ${activityDate(first)} to ${activityDate(last)}`}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{ gap: 12 }}
      >
        {width > 0 &&
          bands.map((band) => <MosaicBand key={band.firstWeek} band={band} width={width} colors={colors} />)}
      </View>
    </View>
  );
}

function MosaicBand({ band, width, colors }: { band: ActivityCalendarBand; width: number; colors: string[] }) {
  const c = useColors();
  const type = useTypography();
  const { fontSize, fontFamily, lineHeight } = type.meta;
  const left = fontSize * 2.8;
  const top = lineHeight + 2;
  const step = (width - left) / band.weeks;
  const size = step * 0.81;

  if (step <= 0) return null;
  const labelWidth = fontSize * 2.1;
  const labels: { label: string; x: number }[] = [];

  for (const { week, label } of band.months) {
    const x = Math.min(left + (week - band.firstWeek) * step, width - labelWidth);
    const previous = labels.at(-1);

    if (!previous || x - previous.x >= labelWidth) labels.push({ label, x });
  }

  return (
    <Svg width={width} height={top + step * 7} accessible={false}>
      <G fill={c.muted} fontSize={fontSize} fontFamily={fontFamily}>
        {labels.map(({ label, x }) => (
          <SvgText key={x} x={x} y={fontSize}>
            {label}
          </SvgText>
        ))}
        {weekdays.map((label, index) => (
          <SvgText key={label} x={0} y={top + index * 2 * step + size / 2 + fontSize * 0.35}>
            {label}
          </SvgText>
        ))}
      </G>
      {band.cells.map(({ day, week, weekday, level }) => (
        <Rect
          key={day.day}
          x={left + (week - band.firstWeek) * step}
          y={top + weekday * step}
          width={size}
          height={size}
          rx={size * 0.16}
          fill={colors[level] ?? colors[0]}
        />
      ))}
    </Svg>
  );
}
