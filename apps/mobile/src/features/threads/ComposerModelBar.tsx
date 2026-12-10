import type { ComponentProps } from "react";
import { View } from "react-native";
import { ComposerModelCapsule, type ComposerModel } from "../composer/ComposerModelCapsule";
import { Skeleton } from "../../ui/Skeleton";
import { composerGeometry } from "../composer/geometry";
import { ComposerEffortPicker } from "../models/ComposerEffortPicker";
import { SpeedIcon } from "../models/SpeedPicker";
import { ComposerPill } from "./ComposerBox";

type Pick = "model" | "speed";

/** The pills take part in the toolbar's wrapping layout alongside Attach and Send. */
export function ComposerModelBar({
  model,
  effort,
  loadingEffort,
  speed,
  compactSpeed,
  iconOnly = false,
  onPick,
}: {
  model?: ComposerModel;
  effort?: Omit<ComponentProps<typeof ComposerEffortPicker>, "onModel">;
  loadingEffort?: boolean;
  speed?: { value: string; label: string };
  compactSpeed: boolean;
  /** Model and effort show only their icons, leaving the row to context use and Send. */
  iconOnly?: boolean;
  onPick: (kind: Pick) => void;
}) {
  return (
    <>
      {model && <ComposerModelCapsule model={model} iconOnly={iconOnly} onPress={() => onPick("model")} />}
      {effort && (
        <View style={{ maxWidth: compactSpeed ? "52%" : "100%", flexShrink: 1 }}>
          <ComposerEffortPicker {...effort} iconOnly={iconOnly} onModel={() => onPick("model")} />
        </View>
      )}
      {loadingEffort && <Skeleton style={{ width: iconOnly ? 36 : 72, height: composerGeometry.secondary }} />}
      {speed && (
        <ComposerPill
          toolbar
          icon="bolt"
          leading={<SpeedIcon value={speed.value} />}
          title={speed.label}
          iconOnly={compactSpeed}
          accessibilityLabel={`Choose speed, ${speed.label}`}
          onPress={() => onPick("speed")}
        />
      )}
    </>
  );
}
