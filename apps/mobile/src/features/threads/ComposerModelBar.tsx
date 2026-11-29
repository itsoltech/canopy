import { useContext, useState, type ComponentProps } from "react";
import { View, useWindowDimensions } from "react-native";
import type { Provider } from "@canopy/contracts";
import { compactEffortName, compactModelName } from "@canopy/domain/model-name";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { styles } from "../../ui/theme";
import { effortLabel } from "../models/catalog";
import { SpeedIcon } from "../models/SpeedPicker";
import { useEffortLabel } from "../settings/display";
import { ComposerPill, ComposerPillViewport } from "./ComposerBox";

type Pick = "model" | "effort" | "speed";

type Pill = ComponentProps<typeof ComposerPill> & { kind: Pick | "role" | "advisor"; compactTitle?: string };

/** A new thread's agent role, measured with the model controls it sits before. */
export type RolePill = Omit<ComponentProps<typeof ComposerPill>, "icon">;

export function ComposerModelBar({
  model,
  effort,
  speed,
  advisor,
  role,
  onPick,
}: {
  model?: {
    name: string;
    profile?: string;
    provider?: Provider;
    agentId?: string;
    accessibilityLabel?: string;
    loading?: boolean;
  };
  effort?: { value: string; loading?: boolean };
  speed?: { value: string; label: string };
  advisor?: { title: string; accessibilityLabel: string; onPress: () => void };
  role?: RolePill | undefined;
  onPick: (kind: Pick) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const displayEffort = useEffortLabel();
  const pills: Pill[] = role ? [{ kind: "role", icon: "user", ...role }] : [];

  if (model) {
    const withProfile = (name: string) => (model.profile ? `${model.profile} · ${name}` : name);
    pills.push({
      kind: "model",
      icon: "cpu-chip",
      leading: model.provider ? <ProviderIcon provider={model.provider} agentId={model.agentId} /> : undefined,
      title: withProfile(model.name),
      compactTitle: withProfile(compactModelName(model.name)),
      accessibilityLabel: model.accessibilityLabel ?? withProfile(model.name),
      loadingWidth: 128,
      loading: model.loading,
      onPress: () => onPick("model"),
    });
  }

  if (effort) {
    const title = displayEffort(effort.value);
    pills.push({
      kind: "effort",
      icon: "light-bulb",
      title,
      compactTitle: compactEffortName(title),
      accessibilityLabel: `Reasoning effort: ${effortLabel(effort.value)}`,
      loadingWidth: 72,
      loading: effort.loading,
      onPress: () => onPick("effort"),
    });
  }

  if (speed) {
    pills.push({
      kind: "speed",
      icon: "bolt",
      leading: <SpeedIcon value={speed.value} />,
      title: speed.label,
      accessibilityLabel: `Speed: ${speed.label}`,
      onPress: () => onPick("speed"),
    });
  }

  if (advisor) pills.push({ kind: "advisor", icon: "chat-bubble-left-right", ...advisor });

  // Re-measure the full row only when its intrinsic size can change.
  const key = JSON.stringify([fontScale, ...pills.map((p) => [p.kind, p.title, p.loading])]);

  return <FittedPills key={key} pills={pills} fontScale={fontScale} />;
}

function FittedPills({ pills, fontScale }: { pills: Pill[]; fontScale: number }) {
  const available = useContext(ComposerPillViewport);
  const [fullWidth, setFullWidth] = useState(0);
  const [widths, setWidths] = useState({ role: 0, effort: 0, speed: 0, advisor: 0 });
  const compact = available > 0 && fullWidth > available;
  const gap = 4;
  const optionWidth = Math.max(140 * fontScale, available / Math.max(1, pills.length));
  const remaining = available - widths.role - widths.effort - widths.speed - widths.advisor - (pills.length - 1) * gap;
  // When even a short model name would be unreadable, let the row scroll with its compact labels.
  const modelWidth = remaining >= 76 * fontScale ? remaining : optionWidth;

  return (
    <View
      onLayout={compact ? undefined : ({ nativeEvent }) => setFullWidth(nativeEvent.layout.width)}
      style={[styles.row, { gap }]}
    >
      {pills.map(({ kind, compactTitle, ...pill }) => (
        <View
          key={kind}
          onLayout={
            kind === "model"
              ? undefined
              : ({ nativeEvent }) => {
                  const { width } = nativeEvent.layout;
                  setWidths((previous) => (previous[kind] === width ? previous : { ...previous, [kind]: width }));
                }
          }
          style={compact && { maxWidth: kind === "model" ? modelWidth : optionWidth }}
        >
          <ComposerPill {...pill} title={(compact && compactTitle) || pill.title} toolbar />
        </View>
      ))}
    </View>
  );
}
