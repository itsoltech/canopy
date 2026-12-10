import { useCallback, useEffect, useId, type ReactNode } from "react";
import { G } from "react-native-svg";
import Animated, {
  makeMutable,
  useAnimatedProps,
  useFrameCallback,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";
import {
  advanceMascotMotion,
  cheerForChange,
  createMascotMotion,
  mascotMatrices,
  mascotTimings,
  type MascotState,
} from "@canopy/ui/mascot-expression";
import { scheduleOnUI } from "react-native-worklets";
import type { MascotCues, MascotDrawing } from "./BotAvatar";
import { HappyEyes, MascotEyes, MascotSclera, MascotSmile } from "./MascotEyes";
import {
  MascotGlassBody,
  MascotGlassDefs,
  MascotGlassDot,
  MascotGlassGlow,
  mascotGlassIds,
  type MascotGlassIds,
} from "./MascotGlass";

const timings = mascotTimings();

// Calm idle breathing is a ±0.5 px 4-second wave; updating every 100 ms keeps it smooth while cutting SVG redraws ~85%.
const IDLE_BREATH_INTERVAL_MS = 100;

// A message can reach several avatars at once. Only one plays the small attention cue.
const attentionOwner = makeMutable<string | null>(null);

function releaseAttention(id: string) {
  "worklet";

  if (attentionOwner.get() === id) attentionOwner.set(null);
}

const AnimatedGroup = Animated.createAnimatedComponent(G<{ matrix?: number[] }>);

interface PartProps {
  matrix?: number[];
  fillOpacity?: number;
  strokeOpacity?: number;
}

function sameMatrix(a: number[] | undefined, b: number[] | undefined) {
  "worklet";

  if (a === b) return true;

  if (!a || !b || a.length !== b.length) return false;

  for (let i = 0; i < a.length; i++) {
    if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 1e-4) return false;
  }

  return true;
}

function samePart(prev: PartProps, next: PartProps) {
  "worklet";

  if (prev.fillOpacity !== next.fillOpacity || prev.strokeOpacity !== next.strokeOpacity) return false;

  // Skip matrix updates for fully transparent parts so hidden loader dots and joy eyes never trigger SVG redraws.
  if (next.fillOpacity === 0 || next.strokeOpacity === 0) return true;

  return sameMatrix(prev.matrix, next.matrix);
}

function setPart(slot: SharedValue<PartProps>, next: PartProps) {
  "worklet";

  if (!samePart(slot.get(), next)) slot.set(next);
}

function isCalmIdle(
  character: ReturnType<typeof createMascotMotion>,
  state: MascotState,
  playful: boolean | undefined,
  timestamp: number,
) {
  "worklet";

  if ((state !== "idle" && state !== "done") || playful || character.cheer) return false;

  if (character.blinkStart !== 0 || timestamp >= character.blinkAt) return false;

  if (timestamp < character.glanceUntil || timestamp >= character.glanceAt) return false;

  if (Math.abs(character.gaze.x) >= 0.005 || Math.abs(character.gaze.y) >= 0.005) return false;
  const { mix } = character;

  return (
    mix.dots === 0 &&
    mix.velocity === 0 &&
    mix.happy < 0.002 &&
    mix.sad < 0.002 &&
    mix.typing < 0.002 &&
    mix.waiting < 0.002
  );
}

function groupsForFrame({ pose, gaze, blink }: ReturnType<typeof advanceMascotMotion>, eyeY: number) {
  "worklet";
  const m = mascotMatrices(pose, gaze, blink, eyeY);

  // Inherit paint alpha down to the paths. Group opacity composites a bitmap on Android.
  const face = pose.opacity * pose.face;
  const joy = face * pose.joy;

  return {
    left: { matrix: m.left, fillOpacity: pose.sides[0].opacity },
    right: { matrix: m.right, fillOpacity: pose.sides[1].opacity },
    morph: { matrix: m.morph, fillOpacity: pose.opacity, strokeOpacity: pose.opacity },
    body: { matrix: m.body },
    face: { fillOpacity: face, strokeOpacity: face },
    lids: { matrix: m.lids },
    gaze: { matrix: m.gaze },
    joy: { matrix: m.joy, strokeOpacity: joy },
  };
}

function Part({
  part,
  children,
  fillOpacity,
  strokeOpacity,
  offsetY,
}: Pick<PartProps, "fillOpacity" | "strokeOpacity"> & {
  part: SharedValue<PartProps>;
  offsetY?: DerivedValue<number> | undefined;
  children: ReactNode;
}) {
  const props = useAnimatedProps<PartProps>(() => {
    const current = part.get();

    return offsetY ? { ...current, matrix: [1, 0, 0, 1, 0, offsetY.get()] } : current;
  });

  return (
    <AnimatedGroup fillOpacity={fillOpacity} strokeOpacity={strokeOpacity} animatedProps={props}>
      {children}
    </AnimatedGroup>
  );
}

function useMascotParts() {
  const left = useSharedValue<PartProps>({ fillOpacity: 0 });
  const right = useSharedValue<PartProps>({ fillOpacity: 0 });
  const morph = useSharedValue<PartProps>({ fillOpacity: 1, strokeOpacity: 1 });
  const body = useSharedValue<PartProps>({});
  const face = useSharedValue<PartProps>({ fillOpacity: 1, strokeOpacity: 1 });
  const lids = useSharedValue<PartProps>({});
  const gaze = useSharedValue<PartProps>({});
  const joy = useSharedValue<PartProps>({ strokeOpacity: 0 });

  return { left, right, morph, body, face, lids, gaze, joy };
}

type MascotParts = ReturnType<typeof useMascotParts>;

function applyParts(parts: MascotParts, next: ReturnType<typeof groupsForFrame>) {
  "worklet";
  setPart(parts.left, next.left);
  setPart(parts.right, next.right);
  setPart(parts.morph, next.morph);
  setPart(parts.body, next.body);
  setPart(parts.face, next.face);
  setPart(parts.lids, next.lids);
  setPart(parts.gaze, next.gaze);
  setPart(parts.joy, next.joy);
}

/** Runs only while visible. The UI thread moves existing SVG groups without rerendering the chat. */
export function AnimatedMascot({
  state = "idle",
  event,
  reaction,
  playful,
  selectedAt,
  faceOffset,
  bodyPath,
  glassIds,
  ...drawing
}: MascotCues &
  MascotDrawing & {
    faceOffset?: DerivedValue<number>;
    bodyPath?: ReactNode;
    glassIds?: MascotGlassIds;
  }) {
  const { body, glass, legacy } = drawing;
  const pupils = legacy?.eyes === "round";
  const id = useId();
  const ids = glassIds ?? mascotGlassIds(id);
  const parts = useMascotParts();
  const model = useSharedValue<ReturnType<typeof createMascotMotion> | null>(null);
  const previous = useSharedValue<MascotCues | null>(null);
  const lastEmit = useSharedValue(-Infinity);

  useEffect(() => () => scheduleOnUI(releaseAttention, id), [id]);

  useFrameCallback(
    useCallback(
      ({ timestamp, timeSincePreviousFrame }) => {
        "worklet";
        const character = model.get() ?? createMascotMotion(timestamp);
        const before = previous.get();
        const cues = { state, event, reaction, selectedAt };
        const cheer = before ? cheerForChange(before, cues) : undefined;

        // A newly selected swatch can mount a frame after the preview. Both follow the original gesture.
        const picked = selectedAt !== before?.selectedAt && selectedAt !== undefined;
        const age = picked ? Math.max(0, Date.now() - selectedAt) : Infinity;

        if (age < timings.cheer.small) {
          character.cheer = { start: timestamp - age, big: false };
        } else if (cheer === true) {
          releaseAttention(id);
          character.cheer = { start: timestamp, big: true };
        } else if (cheer === false && !character.cheer?.big && (attentionOwner.get() ?? id) === id) {
          attentionOwner.set(id);
          character.cheer = { start: timestamp, big: false };
        }

        const cueChanged =
          !before ||
          before.state !== state ||
          before.event !== event ||
          before.reaction !== reaction ||
          before.selectedAt !== selectedAt;

        if (cueChanged) previous.set(cues);

        if (
          !cueChanged &&
          lastEmit.get() > -Infinity &&
          isCalmIdle(character, state, playful, timestamp) &&
          timestamp - lastEmit.get() < IDLE_BREATH_INTERVAL_MS
        ) {
          return;
        }

        const wasCheering = character.cheer !== undefined;

        const pose = advanceMascotMotion(
          character,
          { state, shape: body, pupils, playful },
          timestamp,
          timeSincePreviousFrame ?? 16,
          timings,
        );

        if (wasCheering && !character.cheer) releaseAttention(id);
        model.set(character);
        lastEmit.set(timestamp);
        applyParts(parts, groupsForFrame(pose, body.eyeY));
      },
      [id, body, pupils, playful, selectedAt, state, event, reaction, parts, model, previous, lastEmit],
    ),
  );

  const dot = <MascotGlassDot d={body.body} ids={ids} />;

  return (
    <>
      <MascotGlassDefs ids={ids} glass={glass} />
      <Part part={parts.left} fillOpacity={0}>
        {dot}
      </Part>
      <Part part={parts.right} fillOpacity={0}>
        {dot}
      </Part>
      <Part part={parts.morph} fillOpacity={1} strokeOpacity={1}>
        <MascotGlassGlow ids={ids} />
        <Part part={parts.body}>
          {bodyPath ?? <MascotGlassBody d={body.body} ids={ids} />}
          <Part part={parts.face} offsetY={faceOffset} fillOpacity={1} strokeOpacity={1}>
            <Part part={parts.lids}>
              <MascotSclera {...drawing} />
              <Part part={parts.gaze}>
                <MascotEyes {...drawing} eyeUrl={`url(#${ids.eye})`} />
              </Part>
            </Part>
            <Part part={parts.joy} strokeOpacity={0}>
              <HappyEyes {...drawing} />
            </Part>
            <MascotSmile {...drawing} />
          </Part>
        </Part>
      </Part>
    </>
  );
}
