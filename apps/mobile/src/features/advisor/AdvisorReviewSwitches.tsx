import { Text, View } from "react-native";
import type { AdvisorConfig } from "@canopy/contracts";
import { advisorReviewOptions } from "@canopy/ui/advisor";
import { Switch } from "../../ui/Switch";
import { styles, useColors, useTypography } from "../../ui/theme";

export function AdvisorReviewSwitches({
  value,
  onChange,
  disabled,
  withHints = false,
}: {
  value: AdvisorConfig;
  onChange: (value: AdvisorConfig) => void;
  disabled?: boolean;
  withHints?: boolean;
}) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={withHints && { paddingHorizontal: 16 }}>
      {advisorReviewOptions.map(({ key, label, hint }) => (
        <View key={key} style={[styles.row, { minHeight: 48, gap: withHints ? 12 : 0 }]}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={[type.chrome, { color: withHints ? c.text : c.soft }]}>{label}</Text>
            {withHints && <Text style={[type.meta, { color: c.muted }]}>{hint}</Text>}
          </View>
          <Switch
            size="sm"
            label={label}
            value={value[key]}
            disabled={disabled}
            onChange={(checked) => onChange({ ...value, [key]: checked })}
          />
        </View>
      ))}
    </View>
  );
}
