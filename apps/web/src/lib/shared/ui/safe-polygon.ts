type Point = { x: number; y: number };

type Bounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

function pointBounds(x: number, y: number): Bounds {
  return { left: x, right: x, top: y, bottom: y };
}

/** At fraction t along the trip, the polygon spans the rectangle's four edges interpolated
 * from the origin. Clip [0, 1] to the fractions that contain the sample on both axes. */
function insidePolygon(origin: Bounds, sample: Point, rect: Bounds, tolerance = 0) {
  let first = 0;
  let last = 1;

  // Each edge requires t * edge >= distance.
  function clip(edge: number, distance: number) {
    if (edge === 0) return distance <= 0;

    if (edge > 0) first = Math.max(first, distance / edge);
    else last = Math.min(last, distance / edge);

    return first <= last;
  }

  return (
    clip(rect.right - origin.right, sample.x - origin.right - tolerance) &&
    clip(origin.left - rect.left, origin.left - sample.x - tolerance) &&
    clip(rect.bottom - origin.bottom, sample.y - origin.bottom - tolerance) &&
    clip(origin.top - rect.top, origin.top - sample.y - tolerance)
  );
}

interface Surface {
  anchor: HTMLElement;
  panel: HTMLElement;
  exit: () => void;
}

interface Crossing {
  owner: Surface;
  destination: HTMLElement;
  departed: Set<Surface>;
  pointerId: number;
  origin: Bounds;
  sample?: Point;
  pending?: { element: Element; apply: () => void };
}

// Only open hover surfaces register here. One mouse can be crossing one gap at a time.
const surfaces = new Set<Surface>();
const IDLE_MS = 50;
let crossing: Crossing | undefined;
let lastMove: PointerEvent | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let listeners: AbortController | undefined;

function cancel() {
  clearTimeout(idle);
  idle = undefined;
  crossing = undefined;
}

function contains(surface: Surface, node: Node | null) {
  return surface.anchor.contains(node) || surface.panel.contains(node);
}

function release(hit: Node | null) {
  const trip = crossing;
  cancel();

  if (!trip) return;

  for (const surface of trip.departed) {
    if (surfaces.has(surface) && !contains(surface, hit)) surface.exit();
  }

  if (trip.pending?.element.isConnected && trip.pending.element.contains(hit)) trip.pending.apply();
}

function advance(event: PointerEvent, hit: Node | null) {
  const trip = crossing;

  if (!trip || event.pointerId !== trip.pointerId) return;

  if (contains(trip.owner, hit)) {
    cancel();

    return;
  }

  const next = { x: event.clientX, y: event.clientY };

  if (next.x === trip.sample?.x && next.y === trip.sample.y) return;
  const rect = trip.destination.getBoundingClientRect();

  // On a shallow diagonal two rounded samples can have the same x or y. Allow one pixel
  // of rounding, but keep the last confirmed origin so repeated sideways steps accumulate.
  if (insidePolygon(trip.origin, next, rect)) trip.origin = pointBounds(next.x, next.y);
  else if (!insidePolygon(trip.origin, next, rect, 1)) {
    release(hit);

    return;
  }

  trip.sample = next;
  clearTimeout(idle);
  idle = setTimeout(() => release(document.elementFromPoint(next.x, next.y)), IDLE_MS);
}

function pointerOut(event: PointerEvent) {
  const from = event.target;
  const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;

  if (event.pointerType !== "mouse" || !(from instanceof Node)) return;

  if (!to && crossing) release(null);

  const departed = new Set<Surface>();
  let owner: Surface | undefined;
  let source: HTMLElement | undefined;

  for (const surface of surfaces) {
    if (!contains(surface, from) || contains(surface, to)) continue;
    const endpoint = surface.panel.contains(from) ? surface.panel : surface.anchor;
    departed.add(surface);

    // In a nested menu the innermost departing row determines where the pointer is headed.
    if (!source || source.contains(endpoint)) {
      owner = surface;
      source = endpoint;
    }
  }

  if (!owner || !source) return;

  // The trip can cross the parent panel's padding before it leaves the parent as well.
  // Keep aiming at the child's destination and dismiss both levels if the mouse turns away.
  if (crossing && source.contains(crossing.destination)) {
    for (const surface of departed) crossing.departed.add(surface);
    advance(event, to);

    return;
  }

  cancel();

  // A delayed opening can occur under a stationary mouse. Until we have an actual sample
  // on the source, any point of its rectangle could have been the departure point.
  const previous =
    lastMove?.pointerId === event.pointerId && lastMove.target instanceof Node && source.contains(lastMove.target)
      ? lastMove
      : undefined;

  crossing = {
    owner,
    destination: source === owner.panel ? owner.anchor : owner.panel,
    departed,
    pointerId: event.pointerId,
    origin: previous ? pointBounds(previous.clientX, previous.clientY) : source.getBoundingClientRect(),
  };

  if (!to || event.buttons) release(to);
  else advance(event, to);
}

function pointerMove(event: PointerEvent) {
  if (event.pointerType !== "mouse") return;
  lastMove = event;
  advance(event, event.target instanceof Node ? event.target : null);
}

/** Coordinate only hover reactions. Clicks, touch, keyboard and native hit testing stay independent. */
export function runHoverIntent(event: PointerEvent, element: Element, apply: () => void) {
  if (crossing && event.pointerId === crossing.pointerId && event.pointerType === "mouse") {
    if (!(event.target instanceof Node) || !contains(crossing.owner, event.target)) {
      crossing.pending = { element, apply };

      return;
    }

    cancel();
  }

  apply();
}

export function trackHoverPolygon(anchor: HTMLElement, panel: HTMLElement, exit: () => void) {
  const surface = { anchor, panel, exit };
  surfaces.add(surface);

  if (!listeners) {
    listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    document.addEventListener("pointerout", pointerOut, options);
    document.addEventListener("pointermove", pointerMove, options);
    document.addEventListener("pointerdown", cancel, options);
    document.addEventListener("pointercancel", () => release(null), options);
    document.addEventListener("keydown", cancel, options);
    window.addEventListener("blur", () => release(null), { signal: listeners.signal });
  }

  return () => {
    surfaces.delete(surface);

    if (crossing?.owner === surface) cancel();

    if (surfaces.size) return;
    listeners?.abort();
    listeners = undefined;
    lastMove = undefined;
  };
}
