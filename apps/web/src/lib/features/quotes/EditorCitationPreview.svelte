<script lang="ts">
  import type { EditorControls } from "#lib/features/mentions/editor.ts";
  import { quoteOf } from "#lib/features/mentions/editor.ts";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import { runHoverIntent } from "#lib/shared/ui/safe-polygon.ts";
  import type { QuoteDraft } from "./quote.ts";
  import CitationPreview from "./CitationPreview.svelte";

  let { editor }: { editor: EditorControls | undefined } = $props();
  let preview = $state<{ quote: QuoteDraft; anchor: HTMLElement }>();
  let open = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const id = $props.id();

  $effect(() => {
    if (!open || !preview) return;
    const chip = preview.anchor;
    chip.setAttribute("aria-describedby", id);

    return () => chip.removeAttribute("aria-describedby");
  });

  function closeSoon() {
    clearTimeout(timer);
    timer = setTimeout(() => (open = false), 150);
  }

  function citationChip(target: EventTarget | null) {
    return target instanceof Element ? target.closest<HTMLElement>('[data-element="citation"]') : null;
  }

  $effect(() => {
    const root = editor?.root;

    if (!root) return;

    const show = (event: PointerEvent | FocusEvent) => {
      if (event instanceof PointerEvent && (event.pointerType === "touch" || event.buttons !== 0)) return;

      const chip = citationChip(event.target);

      if (!chip || (event.type === "focusin" && !chip.matches(":focus-visible"))) return;

      if (event.relatedTarget instanceof Node && chip.contains(event.relatedTarget)) return;
      const quote = quoteOf(chip);

      if (!quote) return;
      chip.removeAttribute("title");
      const delay = event.type === "focusin" ? 0 : 400;

      const schedule = () => {
        clearTimeout(timer);

        if (open && preview?.anchor === chip) return;
        timer = setTimeout(() => {
          if (!root.contains(chip)) return;
          preview = { quote, anchor: chip };
          open = true;
        }, delay);
      };

      if (event instanceof PointerEvent) runHoverIntent(event, chip, schedule);
      else schedule();
    };

    const cancelPending = () => clearTimeout(timer);

    const leave = (event: PointerEvent) => {
      const chip = citationChip(event.target);

      if (!chip || (event.relatedTarget instanceof Node && chip.contains(event.relatedTarget))) return;

      if (event.pointerType === "mouse") cancelPending();
      else closeSoon();
    };

    root.addEventListener("pointerover", show);
    root.addEventListener("pointerout", leave);
    root.addEventListener("focusin", show);
    root.addEventListener("focusout", closeSoon);
    root.addEventListener("pointerdown", cancelPending);

    return () => {
      clearTimeout(timer);
      root.removeEventListener("pointerover", show);
      root.removeEventListener("pointerout", leave);
      root.removeEventListener("focusin", show);
      root.removeEventListener("focusout", closeSoon);
      root.removeEventListener("pointerdown", cancelPending);
    };
  });
</script>

<Popover
  bind:open
  label="Citation"
  anchor={preview?.anchor}
  placement="top-start"
  focusOnOpen={false}
  onHoverExit={() => (open = false)}
  morph={false}
  class="w-max max-w-[min(20rem,calc(100vw-1rem))]"
>
  <div
    {id}
    role="presentation"
    onpointerenter={() => clearTimeout(timer)}
    onpointerleave={(event) => {
      if (event.pointerType !== "mouse") closeSoon();
    }}
    onfocusin={() => clearTimeout(timer)}
    class="p-3"
  >
    {#if preview}<CitationPreview quote={preview.quote} />{/if}
  </div>
</Popover>
