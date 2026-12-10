<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { clipped } from "./clipped.ts";
  import { tooltip } from "./tooltip.ts";

  /**
   * One line of text that ends in an ellipsis when it does not fit, with the full text as a tooltip while it is
   * cut off (`hint` while it fits). Overlay rows (docs/ui-scale.md) stay one line high with names of any length.
   *
   *   <TruncatedText text={project.name} />
   */
  let {
    text,
    hint,
    fullText,
    class: className,
    children,
  }: {
    text?: string;
    hint?: string | undefined;
    /** The original value when the displayed text was already shortened. */
    fullText?: string | undefined;
    class?: ClassValue;
    children?: Snippet;
  } = $props();

  let full = $state<string>();
</script>

<span
  class={["block min-w-0 truncate", className]}
  {@attach fullText === undefined ? clipped((fit) => (full = fit.clipped)) : undefined}
  {@attach tooltip(fullText ?? full ?? (hint !== text ? hint : undefined))}
  >{#if children}{@render children()}{:else}{text}{/if}</span
>
