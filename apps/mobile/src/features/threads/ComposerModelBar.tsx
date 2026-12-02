import type { ComponentProps } from "react";
import type { Provider } from "@canopy/contracts";
import { compactModelName } from "@canopy/domain/model-name";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { Skeleton } from "../../ui/Skeleton";
import { composerGeometry } from "../composer/geometry";
import { ComposerEffortPicker } from "../models/ComposerEffortPicker";
import { SpeedIcon } from "../models/SpeedPicker";
import { ComposerPill } from "./ComposerBox";

type Pick = "model" | "speed";

export type RolePill = Omit<ComponentProps<typeof ComposerPill>, "icon">;

/** The pills take part in the toolbar's wrapping layout alongside Attach and Send. */
export function ComposerModelBar({
  model,
  effort,
  loadingEffort,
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
  effort?: Omit<ComponentProps<typeof ComposerEffortPicker>, "onModel">;
  loadingEffort?: boolean;
  speed?: { value: string; label: string };
  advisor?: { title: string; accessibilityLabel: string; disabled?: boolean; onPress: () => void };
  role?: RolePill | undefined;
  onPick: (kind: Pick) => void;
}) {
  const withProfile = (name: string) => (model?.profile ? `${model.profile} · ${name}` : name);

  return (
    <>
      {role && <ComposerPill toolbar icon="user" {...role} />}
      {model && (
        <ComposerPill
          toolbar
          icon="cpu-chip"
          leading={model.provider ? <ProviderIcon provider={model.provider} agentId={model.agentId} /> : undefined}
          title={withProfile(compactModelName(model.name))}
          accessibilityLabel={model.accessibilityLabel ?? withProfile(model.name)}
          loadingWidth={128}
          loading={model.loading}
          onPress={() => onPick("model")}
        />
      )}
      {effort && <ComposerEffortPicker {...effort} onModel={() => onPick("model")} />}
      {loadingEffort && <Skeleton style={{ width: 72, height: composerGeometry.secondary }} />}
      {speed && (
        <ComposerPill
          toolbar
          icon="bolt"
          leading={<SpeedIcon value={speed.value} />}
          title={speed.label}
          accessibilityLabel={`Speed: ${speed.label}`}
          onPress={() => onPick("speed")}
        />
      )}
      {advisor && <ComposerPill toolbar icon="chat-bubble-left-right" {...advisor} />}
    </>
  );
}
