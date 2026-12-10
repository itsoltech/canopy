import { Fragment } from "react";
import { Circle, Ellipse, Path } from "react-native-svg";
import type { MascotDrawing } from "./BotAvatar";

const eyeX = [16, 24];

export function MascotSclera({ body, legacy }: MascotDrawing) {
  return legacy?.eyes === "round"
    ? eyeX.map((x) => <Circle key={x} cx={x} cy={body.eyeY} r={3.2} fill="#ffffff" />)
    : null;
}

export function MascotEyes({ body, legacy, glass, eyeUrl }: MascotDrawing & { eyeUrl: string }) {
  return eyeX.map((x) => {
    if (legacy?.eyes === "round") {
      const px = x + legacy.gaze * 0.9;

      return (
        <Fragment key={x}>
          <Circle cx={px} cy={body.eyeY + 0.4} r={1.6} fill="#09090b" />
          <Circle cx={px - 0.45} cy={body.eyeY - 0.15} r={0.45} fill="#ffffff" opacity={0.9} />
        </Fragment>
      );
    }

    if (legacy?.eyes === "happy")
      return (
        <Path
          key={x}
          d={`M${x - 2.4} ${body.eyeY + 0.8}q2.4 -3 4.8 0`}
          stroke={glass.eyeStroke}
          strokeWidth={1.65}
          fill="none"
          strokeLinecap="round"
        />
      );

    if (legacy?.eyes === "dots")
      return (
        <Fragment key={x}>
          <Circle cx={x} cy={body.eyeY} r={1.95} fill={eyeUrl} />
          <Circle cx={x - 0.52} cy={body.eyeY - 0.58} r={0.5} fill="#ffffff" opacity={glass.isDark ? 0.95 : 0.88} />
        </Fragment>
      );

    return (
      <Fragment key={x}>
        <Ellipse cx={x} cy={body.eyeY} rx={1.95} ry={2.95} fill={eyeUrl} />
        <Circle cx={x - 0.58} cy={body.eyeY - 0.98} r={0.58} fill="#ffffff" opacity={glass.isDark ? 0.95 : 0.9} />
        {!glass.isDark && <Circle cx={x + 0.55} cy={body.eyeY + 1.05} r={0.32} fill="#ffffff" opacity={0.3} />}
      </Fragment>
    );
  });
}

export function HappyEyes({ body, glass }: MascotDrawing) {
  return eyeX.map((x) => (
    <Fragment key={x}>
      <Path
        d={`M${x - 2.3} ${body.eyeY + 1.5}q2.3 -3.9 4.6 0`}
        stroke={glass.deepShadow}
        strokeOpacity={0.26}
        strokeWidth={2.5}
        fill="none"
        strokeLinecap="round"
      />
      <Path
        d={`M${x - 2.3} ${body.eyeY + 1.1}q2.3 -3.9 4.6 0`}
        stroke={glass.eyeStroke}
        strokeWidth={1.85}
        fill="none"
        strokeLinecap="round"
      />
    </Fragment>
  ));
}

export function MascotSmile({ body, legacy, glass }: MascotDrawing) {
  return legacy?.smile ? (
    <Path
      d={`M17.5 ${body.eyeY + 4.5}q2.5 2.2 5 0`}
      stroke={glass.eyeStroke}
      strokeWidth={1.4}
      fill="none"
      strokeLinecap="round"
    />
  ) : null;
}
