import { useContext, useId, useMemo, useSyncExternalStore, type ReactElement } from "react";
import { View } from "react-native";
import Svg from "react-native-svg";
import {
  defaultAppearance,
  eyeColor,
  mascotFor,
  mascotGlassPalette,
  mascotShapes,
  normalizeColor,
  resolveMascotShape,
  type Mascot,
  type MascotGlassPalette,
  type MascotShape,
} from "@canopy/ui/mascot";
import { canAnimate, type MascotState } from "@canopy/ui/mascot-expression";
import type { bots } from "@canopy/contracts";
import { useDevicePreferences } from "../settings/device-preferences";
import { useAppActive } from "../../ui/active";
import { useReducedMotion } from "../../ui/motion";
import { OverlayParent, ROOT_OVERLAY, screenCovered, overlayNested, subscribeOverlays } from "../../ui/overlay-stack";
import { useViewportVisibility } from "../../ui/viewport";
import { MorphingMascot } from "./MorphingMascot";
import { AnimatedMascot } from "./AnimatedMascot";
import { MascotEyes, MascotSmile, MascotSclera } from "./MascotEyes";
import { MascotGlassBody, MascotGlassDefs, MascotGlassGlow, mascotGlassIds } from "./MascotGlass";

export interface MascotCues {
  playful?: boolean | undefined;
  /** Wall-clock time of a shape pick, shared by the preview and its newly mounted swatch. */
  selectedAt?: number | undefined;
  state?: MascotState | undefined;
  event?: string | number | undefined;
  reaction?: string | undefined;
}

interface AvatarOptions extends MascotCues {
  size?: number;
  alive?: boolean;
  morphShape?: boolean;
}

export interface MascotDrawing {
  body: MascotShape;
  fill: string;
  eyes: string;
  glass: MascotGlassPalette;
  legacy: Mascot | undefined;
}

export function BotAvatar({ bot, ...options }: { bot: bots.Bot } & AvatarOptions) {
  const config = bot.configuration;

  return <MascotAvatar id={bot.id} name={config?.name} shape={config?.shape} color={config?.color} {...options} />;
}

export function MascotAvatar({
  id,
  name,
  shape,
  color,
  size = 40,
  alive = true,
  ...cues
}: {
  id: string;
  name?: string | undefined;
  shape?: string | undefined;
  color?: string | undefined;
} & AvatarOptions) {
  const stillIds = mascotGlassIds(useId());
  const hasColor = Boolean(color);
  const legacy = useMemo(() => (hasColor ? undefined : mascotFor(id, shape)), [hasColor, id, shape]);
  const body = useMemo(() => legacy?.shape ?? resolveMascotShape(shape) ?? mascotShapes[0], [legacy, shape]);
  const fill = normalizeColor(color ?? "") ?? legacy?.tone.bodyColor ?? defaultAppearance.color;
  const glass = mascotGlassPalette(fill);
  const drawing = { body, fill, eyes: eyeColor(fill), glass, legacy };

  const still = (
    <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityLabel={name}>
      <MascotGlassDefs ids={stillIds} glass={glass} />
      <MascotGlassGlow ids={stillIds} />
      <MascotGlassBody d={body.body} ids={stillIds} />
      <MascotSclera {...drawing} />
      <MascotEyes {...drawing} eyeUrl={`url(#${stillIds.eye})`} />
      <MascotSmile {...drawing} />
    </Svg>
  );

  if (!canAnimate({ size, alive })) return still;

  return <LiveAvatar key={id} {...drawing} {...cues} name={name} size={size} still={still} />;
}

function LiveAvatar({
  name,
  size,
  still,
  morphShape,
  ...mascot
}: MascotCues & MascotDrawing & { name: string | undefined; size: number; still: ReactElement; morphShape?: boolean }) {
  const device = useDevicePreferences();
  const active = useAppActive();
  const reduced = useReducedMotion();
  const viewport = useViewportVisibility();
  const host = useContext(OverlayParent);

  const covered = useSyncExternalStore(subscribeOverlays, () =>
    host === ROOT_OVERLAY ? screenCovered() : overlayNested(host),
  );

  const Drawing = morphShape ? MorphingMascot : AnimatedMascot;

  const animate =
    !covered && device.loaded && device.values.animatedMascots === "on" && !reduced && active && viewport.visible;

  return (
    <View ref={viewport.ref} onLayout={viewport.onLayout} collapsable={false} style={{ width: size, height: size }}>
      {animate ? (
        <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityLabel={name}>
          <Drawing {...mascot} />
        </Svg>
      ) : (
        still
      )}
    </View>
  );
}
