import type { PluginScene, PluginShape } from "../contract.ts";

type ImageSource = (asset: string) => ImageBitmap | undefined;

type ScenePalette = ReadonlyMap<string, string>;

interface Size {
  width: number;
  height: number;
}

export function readScenePalette(canvas: HTMLCanvasElement): ScenePalette {
  const style = getComputedStyle(canvas);
  const shade = document.documentElement.classList.contains("dark") ? "400" : "700";

  const tokens: [string, string][] = [
    ["foreground", "--theme-ink"],
    ["muted", "--theme-muted"],
    ["accent", "--theme-accent"],
    ["success", `--theme-emerald-${shade}`],
    ["warning", `--theme-amber-${shade}`],
    ["danger", `--theme-rose-${shade}`],
  ];

  return new Map(tokens.map(([color, token]) => [color, style.getPropertyValue(token).trim() || "#000"]));
}

function drawShape(
  context: CanvasRenderingContext2D,
  shape: PluginShape,
  { width, height }: Size,
  palette: ScenePalette,
  image: ImageSource,
) {
  if (shape.type === "image") {
    const bitmap = image(shape.asset);

    if (bitmap)
      context.drawImage(bitmap, shape.x * width, shape.y * height, shape.width * width, shape.height * height);

    return;
  }

  const color = palette.get(shape.color) ?? shape.color;

  if (shape.type === "rect") {
    context.fillStyle = color;
    context.fillRect(shape.x * width, shape.y * height, shape.width * width, shape.height * height);

    return;
  }

  const shorterEdge = Math.min(width, height);
  context.beginPath();

  if (shape.type === "circle") {
    context.fillStyle = color;
    context.arc(shape.x * width, shape.y * height, shape.radius * shorterEdge, 0, Math.PI * 2);
    context.fill();

    return;
  }

  const [first, ...rest] = shape.points;

  if (!first) return;

  context.moveTo(first[0] * width, first[1] * height);

  for (const [x, y] of rest) context.lineTo(x * width, y * height);

  context.strokeStyle = color;
  context.lineWidth = shape.width * shorterEdge;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.stroke();
}

export function drawScene(
  context: CanvasRenderingContext2D,
  scene: PluginScene,
  size: Size,
  elapsed: number,
  palette: ScenePalette,
  image: ImageSource,
) {
  const { width, height } = context.canvas;
  const scaleX = width / size.width;
  const scaleY = height / size.height;
  context.resetTransform();
  context.clearRect(0, 0, width, height);
  let animated = false;

  for (const shape of scene.items) {
    const animation = shape.animation;

    const progress = animation
      ? animation.repeat
        ? (elapsed % animation.duration) / animation.duration
        : Math.min(1, elapsed / animation.duration)
      : 0;

    const offsetX = progress * (animation?.dx ?? 0) * width;
    const offsetY = progress * (animation?.dy ?? 0) * height;
    context.setTransform(scaleX, 0, 0, scaleY, offsetX, offsetY);
    context.globalAlpha = 1 + progress * ((animation?.opacity ?? 1) - 1);
    drawShape(context, shape, size, palette, image);

    if (
      animation &&
      (animation.dx || animation.dy || (animation.opacity !== undefined && animation.opacity !== 1)) &&
      (animation.repeat || progress < 1)
    )
      animated = true;
  }

  return animated;
}
