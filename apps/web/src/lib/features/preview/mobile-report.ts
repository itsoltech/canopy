import {
  paintReport,
  reportMark,
  reportPoint,
  type ReportMark,
  type ReportPoint,
  type ReportTool,
} from "./report-image.ts";

// Metro bundles this document for the isolated mobile WebView. Only the native editor owns the note and draft.
const canvas = document.querySelector("canvas");

if (!canvas) throw new Error("Missing screenshot canvas");

const source = document.createElement("canvas");
const image = new Image();
const marks: ReportMark[] = [];
const notify = (message: string) => window.ReactNativeWebView?.postMessage(message);
let tool: ReportTool = "highlight";
let ready = false;
let saving = false;
let drag: { pointer?: number; start: ReportPoint } | undefined;
let point: ReportPoint | undefined;
let animation = 0;

function fail() {
  ready = false;
  notify("failed");
}

function highlighted() {
  return marks.some((mark) => mark.tool === "highlight");
}

function paint() {
  if (!ready || !canvas) return;
  const draft = drag && point && reportMark(tool, drag.start, point);
  paintReport(canvas, source, draft ? [...marks, draft] : marks);

  if (!point || drag?.pointer !== undefined) return;
  const context = canvas.getContext("2d");

  if (!context) return fail();
  const scale = canvas.width / Math.max(1, canvas.clientWidth);
  context.beginPath();
  context.arc(point.x, point.y, 5 * scale, 0, Math.PI * 2);
  context.strokeStyle = "#000";
  context.lineWidth = 4 * scale;
  context.stroke();
  context.strokeStyle = "#fff";
  context.lineWidth = 2 * scale;
  context.stroke();
}

function redraw() {
  if (animation) return;
  animation = requestAnimationFrame(() => {
    animation = 0;
    paint();
  });
}

function update() {
  paint();
  notify(drag ? "drawing" : highlighted() ? "marked" : marks.length ? "redacted" : "empty");
}

function finish(end?: ReportPoint) {
  const mark = drag && end && reportMark(tool, drag.start, end);

  if (mark) marks.push(mark);
  drag = point = undefined;
  update();
}

canvas.addEventListener("pointerdown", (event) => {
  if (!ready || saving || drag || !event.isPrimary || event.button !== 0) return;
  const start = reportPoint(canvas, event);

  if (!start) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  point = start;
  drag = { start, pointer: event.pointerId };
  notify("drawing");
});

canvas.addEventListener("pointermove", (event) => {
  if (drag?.pointer !== event.pointerId) return;
  point = reportPoint(canvas, event);
  redraw();
});

canvas.addEventListener("pointerup", (event) => {
  if (drag?.pointer === event.pointerId) finish(reportPoint(canvas, event));
});

function cancel(event: PointerEvent) {
  if (drag?.pointer === event.pointerId) finish();
}

canvas.addEventListener("pointercancel", cancel);

canvas.addEventListener("lostpointercapture", cancel);

canvas.addEventListener("contextmenu", (event) => event.preventDefault());

canvas.addEventListener("blur", () => {
  if (ready && point && drag?.pointer === undefined) finish();
});

canvas.addEventListener("keydown", (event) => {
  const key = event.key;

  if (!ready || saving || drag?.pointer !== undefined) return;

  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", " ", "Escape"].includes(key)) return;
  event.preventDefault();

  if (key === "Escape") return finish();
  const { width, height } = canvas;
  const cursor = point ?? { x: Math.floor(width / 2), y: Math.floor(height / 2) };

  if (key === "Enter" || key === " ") {
    if (event.repeat) return;

    if (drag) return finish(cursor);
    point = cursor;
    drag = { start: cursor };
    update();

    return;
  }

  const step = event.shiftKey ? 10 : 1;
  const dx = (Number(key === "ArrowRight") - Number(key === "ArrowLeft")) * step;
  const dy = (Number(key === "ArrowDown") - Number(key === "ArrowUp")) * step;
  point = { x: Math.max(0, Math.min(width, cursor.x + dx)), y: Math.max(0, Math.min(height, cursor.y + dy)) };
  redraw();
});

image.onerror = fail;

image.onload = () => {
  if (image.naturalWidth !== canvas.width || image.naturalHeight !== canvas.height) return fail();
  source.width = canvas.width;
  source.height = canvas.height;
  const context = source.getContext("2d");

  if (!context) return fail();
  context.drawImage(image, 0, 0);
  ready = true;
  update();
};

async function sendPng(blob: Blob | null, limit: number) {
  if (!blob?.size || blob.type !== "image/png") return fail();

  if (blob.size > limit) {
    saving = false;
    notify("too-large");

    return;
  }

  // Keep individual messages small, avoiding a second full-size base64 copy on the native JS thread.
  notify("png:" + blob.size);
  const chunkSize = 48 * 1024;

  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
    notify("part:" + btoa(String.fromCharCode(...bytes)));
  }

  notify("done");
}

function receive(event: Event) {
  if (!(event instanceof MessageEvent) || event.source || !canvas) return;
  event.stopPropagation();
  const command = String(event.data);

  if (!image.src && /^data:image\/(?:png|jpeg);base64,/.test(command)) {
    image.src = command;

    return;
  }

  if (!ready) return;

  if (command === "resume") saving = false;

  if (saving) return;

  if (command.startsWith("save:")) {
    if (drag || !highlighted()) return notify("busy");
    saving = true;
    point = undefined;
    // Repaint from the untouched source. The shared renderer always paints opaque masks last.
    paintReport(canvas, source, marks);
    canvas.toBlob((blob) => void sendPng(blob, Number(command.slice(5))).catch(fail), "image/png");
  } else if ((command === "highlight" || command === "redact") && !drag) {
    tool = command;
    notify(tool);
    canvas.setAttribute("aria-label", tool === "highlight" ? "Highlight a problem" : "Redact private details");
    finish();
  } else if (command === "undo" && !drag) {
    marks.pop();
    finish();
  }
}

window.addEventListener("error", fail);

window.addEventListener("message", receive);

document.addEventListener("message", receive);

notify("start");
