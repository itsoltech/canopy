import { Circle, Ellipse, Path } from "react-native-svg";
import type { MascotDrawing } from "./BotAvatar";

const eyeX = [16, 24];

export function MascotSclera({ body, legacy }: MascotDrawing) {
  return legacy?.eyes === "round"
    ? eyeX.map((x) => <Circle key={x} cx={x} cy={body.eyeY} r={3.2} fill="#ffffff" />)
    : null;
}

export function MascotEyes({ body, legacy, eyes }: MascotDrawing) {
  return eyeX.map((x) => {
    if (legacy?.eyes === "round")
      return <Circle key={x} cx={x + legacy.gaze * 0.9} cy={body.eyeY + 0.4} r={1.6} fill="#09090b" />;

    if (legacy?.eyes === "happy")
      return (
        <Path
          key={x}
          d={`M${x - 2.4} ${body.eyeY + 0.8}q2.4 -3 4.8 0`}
          stroke={eyes}
          strokeWidth={1.6}
          fill="none"
          strokeLinecap="round"
        />
      );

    return <Ellipse key={x} cx={x} cy={body.eyeY} rx={legacy ? 1.9 : 2.1} ry={legacy ? 1.9 : 3.2} fill={eyes} />;
  });
}

export function HappyEyes({ body, eyes }: MascotDrawing) {
  return eyeX.map((x) => (
    <Path
      key={x}
      d={`M${x - 2.4} ${body.eyeY + 1.2}q2.4 -4.2 4.8 0`}
      stroke={eyes}
      strokeWidth={1.8}
      fill="none"
      strokeLinecap="round"
    />
  ));
}

export function MascotSmile({ body, legacy, eyes }: MascotDrawing) {
  return legacy?.smile ? (
    <Path
      d={`M17.5 ${body.eyeY + 4.5}q2.5 2.2 5 0`}
      stroke={eyes}
      strokeWidth={1.4}
      fill="none"
      strokeLinecap="round"
    />
  ) : null;
}
