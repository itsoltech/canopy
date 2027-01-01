<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { LineReveal } from "../streaming/line-reveal.svelte.ts";
  import MarkdownBlocks from "./MarkdownBlocks.svelte";
  import { provideInlineElements, withSentinels, type InlineElements } from "./inline-elements.ts";
  import { StreamingTokens } from "./streaming-tokens.ts";
  import { provideImages, type ImageRenderer, type LinkIconRenderer } from "./images.ts";
  import { provideDiagrams } from "./diagrams.ts";

  /**
   * Markdown from agents, rendered from marked's token tree by Svelte components. Nothing is
   * injected as HTML: allowlisted source elements become inert trees rendered by Svelte. Links and
   * images use the caller’s existing file handlers and image policy; scripts and source styles are dropped.
   *
   * `breaks`: preserve prose whitespace, including single line breaks, spaces and tabs (people and bus messages).
   *
   * `streaming`: the text is still arriving. It shows line by line (`LineReveal`), is parsed again only
   * when a line is revealed, re-lexing the last block when earlier blocks are independent
   * (`StreamingTokens`); unchanged tokens retain their identity. Each new block,
   * list item, table row and code line resolves in (motion.css `t-stream`).
   *
   * `animateProse`: reveal new prose inside existing blocks as well as in new ones.
   *
   * `elements`: the caller's inline elements over ranges of `text` (mention chips; inline-elements.ts).
   *
   * `linkIcon`: only messages opt in. File previews and other Markdown never request site icons.
   *
   * `diagrams`: draw ` ```mermaid ` fences as diagrams (`MermaidDiagram`) once the text is complete.
   */
  let {
    text,
    streaming = false,
    animateProse = false,
    breaks = false,
    elements,
    image,
    linkIcon,
    diagrams = false,
    class: className,
  }: {
    text: string;
    streaming?: boolean;
    animateProse?: boolean;
    breaks?: boolean;
    elements?: InlineElements | undefined;
    image?: ImageRenderer;
    linkIcon?: LinkIconRenderer;
    diagrams?: boolean;
    class?: ClassValue;
  } = $props();

  provideImages({
    get render() {
      return image;
    },
    get linkIcon() {
      return linkIcon;
    },
  });

  provideDiagrams({
    get enabled() {
      return diagrams && !streaming;
    },
  });

  const marked = $derived(elements && elements.ranges.length > 0 ? withSentinels(text, elements) : undefined);

  // Read through getters: the context follows the props. `render` is only reached through a sentinel, so with elements.
  provideInlineElements({
    get render() {
      return elements!.render;
    },
    restore: (code: string) => marked?.context.restore(code) ?? code,
  });

  const reveal = new LineReveal(
    () => marked?.text ?? text,
    () => streaming,
  );

  const parser = new StreamingTokens();
  const tokens = $derived(parser.update(reveal.text, breaks));

  // Keep the same inline nodes when completion flushes the last line.
  let hasStreamed = $state(false);

  $effect.pre(() => {
    if (animateProse && streaming) hasStreamed = true;
  });

  const revealProse = $derived(animateProse && (streaming || hasStreamed));
</script>

<div
  class={[
    "grid grid-cols-1 gap-[calc(--spacing(3)*var(--interface-spacing-scale))] text-base/7 text-pretty wrap-anywhere text-zinc-800 select-text sm:text-sm sm:leading-(--line-prose) dark:text-zinc-200",
    streaming && "t-stream",
    streaming && revealProse && "t-stream-prose",
    className,
  ]}
>
  <MarkdownBlocks {tokens} {streaming} {breaks} {revealProse} />
</div>
