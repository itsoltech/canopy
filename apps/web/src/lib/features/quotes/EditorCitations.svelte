<script lang="ts">
  import { QUOTE_LIMITS } from "@canopy/domain";
  import type { EditorControls } from "#lib/features/mentions/editor.ts";
  import { quoteOf } from "#lib/features/mentions/editor.ts";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { useCitationSource } from "./citation-source.ts";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import type { QuoteDraft } from "./quote.ts";
  import EditorCitationPreview from "./EditorCitationPreview.svelte";
  import { untrack } from "svelte";
  import { caretAfter } from "#lib/features/mentions/caret.ts";
  import { useQuoteDrafts } from "./quote-drafts.svelte.ts";

  let {
    editor,
    quotes,
    quoteKey,
  }: {
    editor: EditorControls | undefined;
    quotes: readonly QuoteDraft[];
    quoteKey?: string | undefined;
  } = $props();

  const revealSource = useCitationSource();

  // Keep the hover preview unmounted until the editor's exit and focus restoration finish.
  let selected = $state<{ quote: QuoteDraft; anchor: HTMLElement }>();
  let open = $state(false);
  let excerpt = $state("");
  let comment = $state("");
  let offset = $state(6);
  let returnToComposer = true;

  $effect(() => {
    const root = editor?.root;
    const chip = selected?.anchor;

    if (!open || !root || !chip) return;

    const measure = () => {
      offset = 6 + Math.max(0, chip.getBoundingClientRect().top - root.getBoundingClientRect().top);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(chip);
    root.addEventListener("scroll", measure, { passive: true });

    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", measure);
    };
  });

  function edit(chip: HTMLElement) {
    const quote = quoteOf(chip);

    if (!quote) return;
    chip.removeAttribute("title");
    selected = { quote, anchor: chip };
    excerpt = quote.text;
    comment = quote.comment;
    returnToComposer = true;
    open = true;
  }

  $effect(() => {
    const key = quoteKey;
    const controls = editor;

    if (key && controls)
      return untrack(() =>
        useQuoteDrafts().connect(key, (quote, shouldEdit, append) => {
          if (append && !controls.root?.isContentEditable) return false;
          const chip = controls.insertQuote(quote, append);

          if (shouldEdit && chip) edit(chip);

          return !!chip;
        }),
      );
  });

  $effect(() => {
    void quotes;
    const root = editor?.root;

    if (!root) return;

    const activate = (event: Event) => {
      const chip =
        event.target instanceof Element ? event.target.closest<HTMLElement>('[data-element="citation"]') : null;

      const quote = chip && quoteOf(chip);

      if (!chip || !quote) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      edit(chip);
    };

    const keydown = (event: KeyboardEvent) => {
      if (event.target === root) return;

      const chip =
        event.target instanceof HTMLElement && event.target.closest<HTMLElement>('[data-element="citation"]');

      if (!chip) return;

      if (event.key === "Enter" || event.key === " ") activate(event);
      else if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        event.stopImmediatePropagation();
        editor?.replaceQuote(chip);
      }
    };

    root.addEventListener("click", activate);
    root.addEventListener("keydown", keydown, true);

    return () => {
      root.removeEventListener("click", activate);
      root.removeEventListener("keydown", keydown, true);
    };
  });

  function save() {
    if (!selected || !excerpt.trim()) return;
    open = false;
    editor?.replaceQuote(selected.anchor, { ...selected.quote, text: excerpt, comment });
  }

  function closed() {
    if (open || !selected) return;
    const id = selected.quote.id;
    selected = undefined;
    const root = editor?.root;

    if (!returnToComposer || !root) return;

    const chip = [...root.querySelectorAll<HTMLElement>('[data-element="citation"]')].find(
      (node) => quoteOf(node)?.id === id,
    );

    if (!chip) return;
    root.focus({ preventScroll: true });
    caretAfter(chip);
  }

  function keydown(event: KeyboardEvent) {
    const inComment = event.target instanceof HTMLTextAreaElement && event.target.name === "comment";

    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing &&
      (inComment || event.metaKey || event.ctrlKey)
    ) {
      event.preventDefault();
      event.stopPropagation();
      save();
    }
  }

  async function reveal() {
    if (!selected) return;
    returnToComposer = false;
    open = false;

    if (!(await revealSource(create(ui.QuoteSchema, selected.quote))))
      toast("Could not find the source. Try loading earlier messages.", { tone: "error" });
  }
</script>

{#if !selected}<EditorCitationPreview {editor} />{/if}

<Popover
  bind:open
  label="Edit citation"
  anchor={selected?.anchor}
  placement="top-start"
  {offset}
  followMotion
  panelKeydown={keydown}
  onclose={closed}
  class="w-80 max-w-[calc(100vw-1rem)]"
>
  <form
    class="grid gap-3 p-3"
    onsubmit={(event) => {
      event.preventDefault();
      event.stopPropagation();
      save();
    }}
  >
    <Textarea
      name="excerpt"
      aria-label="Quoted passage"
      bind:value={excerpt}
      rows={3}
      maxlength={QUOTE_LIMITS.maxTextChars}
      resize={false}
      class="max-h-60"
    />
    <Textarea
      name="comment"
      aria-label="Comment (optional)"
      bind:value={comment}
      rows={2}
      maxlength={QUOTE_LIMITS.maxCommentChars}
      data-autofocus
      resize={false}
    />
    <div class="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" onclick={reveal}>Jump to source</Button>
      <Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
      <Button type="submit" disabled={!excerpt.trim()}>Save</Button>
    </div>
  </form>
</Popover>
