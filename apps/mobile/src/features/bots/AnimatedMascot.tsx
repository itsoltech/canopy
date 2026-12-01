import { useCallback, useEffect, useId, type ReactNode } from "react";
import { G, Path } from "react-native-svg";
import Animated, {
  makeMutable,
  useAnimatedProps,
  useFrameCallback,
  useSharedValue,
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
}: Pick<PartProps, "fillOpacity" | "strokeOpacity"> & {
  frame: SharedValue<Groups | null>;
  name: keyof Groups;
  children: ReactNode;
}) {
  const props = useAnimatedProps<PartProps>(() => frame.get()?.[name] ?? {});

  return (
    <AnimatedGroup fillOpacity={fillOpacity} strokeOpacity={strokeOpacity} animatedProps={props}>
      {children}
    </AnimatedGroup>
  );
}

/** Runs only while visible. The UI thread moves existing SVG groups without rerendering the chat. */
export function AnimatedMascot({ state = "idle", event, reaction, ...drawing }: MascotCues & MascotDrawing) {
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
        const cues = { state, event, reaction };
        const cheer = before ? cheerForChange(before, cues) : undefined;

        if (cheer === true) {
          releaseAttention(id);
          character.cheer = { start: timestamp, big: true };
        } else if (cheer === false && !character.cheer?.big && (attentionOwner.get() ?? id) === id) {
          attentionOwner.set(id);
          character.cheer = { start: timestamp, big: false };
        }

        if (!before || before.state !== state || before.event !== event || before.reaction !== reaction)
          previous.set(cues);

        const wasCheering = character.cheer !== undefined;

        const pose = advanceMascotMotion(
          character,
          { state, shape: body, pupils },
          timestamp,
          timeSincePreviousFrame ?? 16,
          timings,
        );

        if (wasCheering && !character.cheer) releaseAttention(id);
        model.set(character);
        frame.set(groupsForFrame(pose, body.eyeY));
      },
      [id, body, pupils, state, event, reaction, frame, model, previous],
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
          {path}
          <Part frame={frame} name="face" fillOpacity={1} strokeOpacity={1}>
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
