import type { ui } from "@canopy/contracts";
import { Text, View } from "react-native";
import { Button } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";

export function FinishFinding({
  finding,
  onJump,
  currentEntryId,
}: {
  finding: ui.BotFinishFinding;
  currentEntryId?: string;
  onJump?: ((id: string) => void) | undefined;
}) {
  const c = useColors();
  const t = useTypography();
  const original = finding.originalEntryId !== currentEntryId && finding.originalEntryId;
  const correction = finding.correctionEntryId !== currentEntryId && finding.correctionEntryId;

  return (
    <View style={{ gap: 4, borderLeftWidth: 2, borderColor: c.warning, paddingLeft: 10 }}>
      <Text style={[t.chrome, { color: c.strong }]}>Finish check</Text>
      {!!finding.requirement && (
        <Text selectable style={[t.small, { color: c.muted }]}>
          {finding.requirement}
        </Text>
      )}
      <Text selectable style={[t.body, { color: c.text }]}>
        {finding.gap}
      </Text>
      {onJump && (!!original || !!correction) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {!!original && (
            <Button size="sm" variant="ghost" title="View original reply" onPress={() => onJump(original)} />
          )}
          {!!correction && (
            <Button size="sm" variant="ghost" title="View correction" onPress={() => onJump(correction)} />
          )}
        </View>
      )}
    </View>
  );
}
