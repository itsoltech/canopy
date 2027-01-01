import { positionNow } from "#lib/shared/ui/floating.ts";
import { promptGradients, type PromptEffect } from "@canopy/client-state/playful";
import { palette } from "@canopy/ui";
import { promptGlyphs } from "@canopy/ui/prompt-art";
import "./prompt-preview.css";

export type PreviewRange = { range: Range; hint: string; effect: PromptEffect };

export function instructionCard({ range, effect, hint }: PreviewRange) {
  const tip = document.createElement("div");
  tip.popover = "manual";
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("aria-live", "polite");
  tip.className =
    "t-tt prompt-preview fixed inset-auto top-(--float-y) left-(--float-x) m-0 max-w-[min(22rem,100vw-1rem)] rounded-2xl px-4 py-3 text-sm/5 text-ink";
  const tones = promptGradients[effect];
  const edge = tones.map((tone) => palette[tone][500]);
  const ink = tones.map((tone) => `light-dark(${palette[tone][800]}, ${palette[tone][300]})`);
  tip.style.setProperty("--prompt-edge", edge.join(", "));
  tip.style.setProperty("--prompt-ink", ink.join(", "));
  tip.style.setProperty("--prompt-tint", palette[tones[0]][500]);
  tip.style.setProperty("--prompt-icon", `light-dark(${palette[tones[1]][600]}, ${palette[tones[1]][300]})`);

  const header = document.createElement("div");
  header.className = "mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5";
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 22 18");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("class", "w-5 shrink-0 fill-current text-(--prompt-icon)");
  const path = document.createElementNS(icon.namespaceURI, "path");
  path.setAttribute("d", promptGlyphs[effect]);
  path.setAttribute("fill-rule", "evenodd");
  icon.append(path);

  const name = document.createElement("strong");
  name.className = "prompt-preview-name font-semibold";
  name.textContent = range.toString().replace(/\s+/g, " ").replaceAll("\u200b", "");
  const label = document.createElement("div");
  label.className = "ml-auto text-xs/4 text-muted";
  label.textContent = "Agent instruction";
  header.append(icon, name, label);
  tip.append(header, hint);

  return tip;
}

function hit({ range }: PreviewRange, x: number, y: number) {
  for (const rect of range.getClientRects()) {
    if (rect.left <= x && x < rect.right && rect.top <= y && y < rect.bottom) return true;
  }

  return false;
}

/** A read-only preview anchored to the phrase. Never insert links or buttons into the editor. */
export function promptPreview(root: HTMLElement, phrases: PreviewRange[]) {
  const listeners = new AbortController();
  const { signal } = listeners;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: PreviewRange | undefined;
  let tip: HTMLElement | undefined;

  function hide() {
    clearTimeout(timer);
    active = undefined;
    tip?.remove();
    tip = undefined;
  }

  function show(phrase: PreviewRange) {
    if (active !== phrase || !root.isConnected) return;
    tip = instructionCard(phrase);
    tip.classList.add("pointer-events-none");
    document.body.append(tip);
    tip.showPopover();
    const box = phrase.range.getBoundingClientRect();
    const field = (root.closest(".t-composer-editor") ?? root).getBoundingClientRect();

    const anchor = field.top > tip.offsetHeight + 20 ? new DOMRect(box.x, field.top, box.width, field.height) : box;

    positionNow({ getBoundingClientRect: () => anchor }, tip, { placement: "top", offset: 8 });
  }

  function preview(phrase: PreviewRange | undefined, delay = 0) {
    if (phrase === active) return;
    hide();

    if (!phrase) return;
    active = phrase;

    if (delay) timer = setTimeout(() => show(phrase), delay);
    else show(phrase);
  }

  const atPoint = (event: PointerEvent) => phrases.find((phrase) => hit(phrase, event.clientX, event.clientY));

  function hover(event: PointerEvent) {
    if (event.pointerType === "mouse" && !event.buttons) preview(atPoint(event), 500);
  }

  function tap(event: PointerEvent) {
    if (event.pointerType !== "mouse" && event.isPrimary && document.getSelection()?.isCollapsed) {
      preview(atPoint(event));
    }
  }

  function arrow(event: KeyboardEvent) {
    if (!event.key.startsWith("Arrow")) return;
    const selection = document.getSelection();

    if (!selection?.isCollapsed || !selection.focusNode) return;
    const node = selection.focusNode;
    preview(
      phrases.find(({ range }) => range.isPointInRange(node, selection.focusOffset)),
      500,
    );
  }

  root.addEventListener("pointermove", hover, { signal });
  root.addEventListener("pointerup", tap, { signal });
  root.addEventListener(
    "pointerleave",
    (event) => {
      if (event.pointerType === "mouse") hide();
    },
    { signal },
  );
  root.addEventListener("keyup", arrow, { signal });
  root.addEventListener("blur", hide, { signal });
  document.addEventListener("keydown", hide, { capture: true, signal });
  document.addEventListener("pointerdown", hide, { capture: true, signal });
  document.addEventListener("scroll", hide, { capture: true, signal });
  window.addEventListener("resize", hide, { signal });

  return () => {
    listeners.abort();
    hide();
  };
}
