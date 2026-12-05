import { useCallback, useEffect, useId, type ReactNode } from "react";
import { G, Path } from "react-native-svg";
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
} from "@canopy/ui/mascot-expression";
import { scheduleOnUI } from "react-native-worklets";
import type { MascotCues, MascotDrawing } from "./BotAvatar";
import { HappyEyes, MascotEyes, MascotSclera, MascotSmile } from "./MascotEyes";

const timings = mascotTimings();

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

function groupsForFrame({ pose, gaze, blink }: ReturnType<typeof advanceMascotMotion>, eyeY: number) {
  "worklet";
  const m = mascotMatrices(pose, gaze, blink, eyeY);

  // Inherit paint alpha down to the paths. Group opacity composites a bitmap on Android.
  const face = pose.opacity * pose.face;
  const joy = face * pose.joy;

  return {
    left: { matrix: m.left, fillOpacity: pose.sides[0].opacity },
    right: { matrix: m.right, fillOpacity: pose.sides[1].opacity },
    morph: { matrix: m.morph, fillOpacity: pose.opacity },
    body: { matrix: m.body },
    face: { fillOpacity: face, strokeOpacity: face },
    lids: { matrix: m.lids },
    gaze: { matrix: m.gaze },
    joy: { matrix: m.joy, strokeOpacity: joy },
  };
}

type Groups = ReturnType<typeof groupsForFrame>;

function Part({
  frame,
  name,
  children,
  fillOpacity,
  strokeOpacity,
  offsetY,
}: Pick<PartProps, "fillOpacity" | "strokeOpacity"> & {
  frame: SharedValue<Groups | null>;
  offsetY?: DerivedValue<number> | undefined;
  name: keyof Groups;
  children: ReactNode;
}) {
  const props = useAnimatedProps<PartProps>(() => {
    const part = frame.get()?.[name] ?? {};

    return offsetY ? { ...part, matrix: [1, 0, 0, 1, 0, offsetY.get()] } : part;
  });

  return (
    <AnimatedGroup fillOpacity={fillOpacity} strokeOpacity={strokeOpacity} animatedProps={props}>
      {children}
    </AnimatedGroup>
  );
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
  ...drawing
}: MascotCues & MascotDrawing & { faceOffset?: DerivedValue<number>; bodyPath?: ReactNode }) {
  const { body, fill, legacy } = drawing;
  const pupils = legacy?.eyes === "round";
  const id = useId();
  const frame = useSharedValue<Groups | null>(null);
  const model = useSharedValue<ReturnType<typeof createMascotMotion> | null>(null);
  const previous = useSharedValue<MascotCues | null>(null);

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

        if (
          !before ||
          before.state !== state ||
          before.event !== event ||
          before.reaction !== reaction ||
          before.selectedAt !== selectedAt
        )
          previous.set(cues);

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
        frame.set(groupsForFrame(pose, body.eyeY));
      },
      [id, body, pupils, playful, selectedAt, state, event, reaction, frame, model, previous],
    ),
  );

  const path = <Path d={body.body} fill={fill} />;

  return (
    <>
      <Part frame={frame} name="left" fillOpacity={0}>
        {path}
      </Part>
      <Part frame={frame} name="right" fillOpacity={0}>
        {path}
      </Part>
      <Part frame={frame} name="morph" fillOpacity={1}>
        <Part frame={frame} name="body">
          {bodyPath ?? path}
          <Part frame={frame} name="face" offsetY={faceOffset} fillOpacity={1} strokeOpacity={1}>
            <Part frame={frame} name="lids">
              <MascotSclera {...drawing} />
              <Part frame={frame} name="gaze">
                <MascotEyes {...drawing} />
              </Part>
            </Part>
            <Part frame={frame} name="joy" strokeOpacity={0}>
              <HappyEyes {...drawing} />
            </Part>
            <MascotSmile {...drawing} />
          </Part>
        </Part>
      </Part>
    </>
  );
}
