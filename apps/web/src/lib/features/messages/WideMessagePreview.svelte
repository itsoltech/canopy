<script lang="ts">
  import type { Snippet } from "svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let { source, text, children }: { source: HTMLElement | undefined; text: string; children: Snippet } = $props();

  // A fresh message object can carry the same text and use the same rendered blocks.
  const content = $derived(text);
  let available = $state(false);
  let open = $state(false);
  let mounted = $state(false);

  function intrinsicTableWidth(table: HTMLElement, parent: HTMLElement) {
    // Unwrapping the live table can shrink the feed and clamp its scroll position during layout.
    const probe = document.createElement("div");
    probe.className = "invisible fixed start-0 top-0 size-0 overflow-clip [contain:strict]";
    probe.inert = true;
    const copy = document.importNode(table, true);
    copy.style.width = "max-content";
    probe.append(copy);
    parent.append(probe);
    const width = copy.offsetWidth;
    probe.remove();

    return width;
  }

  function watchWidth(node: HTMLElement, text: string) {
    available = false;

    if (!text) return;

    const blocks = [...node.querySelectorAll<HTMLElement>("table, pre, .diff-surface")];

    if (blocks.length === 0) return;

    function measure() {
      const root = document.documentElement;
      const rem = Number.parseFloat(getComputedStyle(root).fontSize);
      // Dialog's wide layout leaves 2rem outside and 3rem inside. Allow for its scrollbar as well.
      const previewWidth = root.clientWidth - 6 * rem;
      const minimumGain = 2 * rem;

      available =
        matchMedia("(min-width: 40rem)").matches &&
        !node.closest("[hidden], [inert]") &&
        blocks.some((block) => {
          const table = block.tagName === "TABLE";
          const inline = table ? block.parentElement : block;

          if (!inline) return false;
          const inlineWidth = inline.clientWidth;
          const availableWidth = previewWidth - (node.clientWidth - inlineWidth);

          if (!inlineWidth || availableWidth < inlineWidth + minimumGain) return false;

          const naturalWidth = table ? intrinsicTableWidth(block, inline) : block.scrollWidth;

          return naturalWidth >= inlineWidth + minimumGain;
        });
    }

    const observer = new ResizeObserver(measure);
    observer.observe(node);

    for (const block of blocks) observer.observe(block);
    window.addEventListener("resize", measure);
    document.fonts.addEventListener("loadingdone", measure);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }

  $effect(() => {
    if (source) return watchWidth(source, content);
    available = false;
  });
</script>

{#if available}
  <span class="absolute start-full top-0" data-quote-skip>
    <IconButton
      icon="arrows-pointing-out"
      label="Open wide preview"
      size="xs"
      aria-haspopup="dialog"
      onclick={() => {
        mounted = true;
        open = true;
      }}
    />
  </span>
{/if}

{#if mounted}
  <Dialog title="Message preview" size="wide" stickyHeader bind:open onexited={() => (mounted = false)}>
    {@render children()}
  </Dialog>
{/if}
