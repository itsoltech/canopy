export type ReportTool = "highlight" | "redact";

export type ReportPoint = { x: number; y: number };

export type ReportMark = ReportPoint & { tool: ReportTool; width: number; height: number };

export function reportPoint(canvas: HTMLCanvasElement, event: PointerEvent): ReportPoint | undefined {
  const box = canvas.getBoundingClientRect();

  if (!box.width || !box.height || !canvas.width || !canvas.height) return;

  return {
    x: Math.max(0, Math.min(canvas.width, ((event.clientX - box.left) * canvas.width) / box.width)),
    y: Math.max(0, Math.min(canvas.height, ((event.clientY - box.top) * canvas.height) / box.height)),
  };
}

export function reportMark(tool: ReportTool, start: ReportPoint, end: ReportPoint): ReportMark | undefined {
  if (start.x === end.x || start.y === end.y) return;
  const x = Math.floor(Math.min(start.x, end.x));
  const y = Math.floor(Math.min(start.y, end.y));
  const width = Math.ceil(Math.max(start.x, end.x)) - x;
  const height = Math.ceil(Math.max(start.y, end.y)) - y;

  return { tool, x, y, width, height };
}

export function freezeFrame(source: HTMLCanvasElement): HTMLCanvasElement {
  const frame = document.createElement("canvas");
  paintReport(frame, source, []);

  return frame;
}

export function paintReport(canvas: HTMLCanvasElement, source: HTMLCanvasElement, marks: readonly ReportMark[]): void {
  if (canvas === source || !source.width || !source.height) throw new Error("Invalid preview frame");
  const context = canvas.getContext("2d");

  if (!context || context.isContextLost?.() || source.getContext("2d")?.isContextLost?.()) {
    throw new Error("Canvas is unavailable");
  }

  // Clear old marks even where the source is transparent, and reset the drawing state.
  if (canvas.width === source.width && canvas.height === source.height && context.reset) context.reset();
  else {
    canvas.width = source.width;
    canvas.height = source.height;
  }

  context.drawImage(source, 0, 0);
  const thickness = Math.max(2, Math.round(Math.max(source.width, source.height) / 480));

  for (const { tool, x, y, width, height } of marks) {
    if (tool !== "highlight") continue;
    context.strokeStyle = "#18181b";
    context.lineWidth = thickness * 2;
    context.strokeRect(x, y, width, height);
    context.strokeStyle = "#ffda37";
    context.lineWidth = thickness;
    context.strokeRect(x, y, width, height);
  }

  // Mask whole pixels last, regardless of the order in which the user added marks.
  context.fillStyle = "#000";

  for (const { tool, x, y, width, height } of marks) {
    if (tool !== "redact") continue;
    const left = Math.floor(x);
    const top = Math.floor(y);
    context.fillRect(left, top, Math.ceil(x + width) - left, Math.ceil(y + height) - top);
  }
}

export async function exportReport(source: HTMLCanvasElement, marks: readonly ReportMark[]): Promise<File> {
  const canvas = document.createElement("canvas");
  paintReport(canvas, source, marks);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));

  if (!blob?.size || blob.type !== "image/png") throw new Error("Could not encode preview image");

  return new File([blob], "preview.png", { type: blob.type });
}
