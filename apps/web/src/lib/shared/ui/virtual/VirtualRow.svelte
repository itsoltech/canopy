<script lang="ts">
  import type { Snippet } from "svelte";
  import { untrack } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import type { TransitionConfig } from "svelte/transition";
  import { provideMemoryScope, type UiMemory } from "../memory.ts";
  import { expand, stagger } from "../motion.ts";
  import type { Entrance } from "./feed-entrances.ts";

  /**
   * One article of a VirtualFeed: measured while mounted (`measure`), and the scope of the UI memory
   * its content uses, so the row looks the same when it is scrolled back into view. A new row enters once
   * (`enter`: motion.css `t-rise` for one that arrived, `t-reveal` for the first rows replacing a
   * skeleton, `t-unfold` for inserted work rows, staggered by `order`). Rows revealed by a manual
   * toggle grow into place. Layout/style containment bounds streaming reflow to this row without
   * clipping shadows, focus rings or overlays.
   */
  let {
    key,
    position,
    count,
    memory,
    measure,
    enter,
    exiting,
    children,
  }: {
    key: string;
    position: number;
    count: number;
    memory: UiMemory;
    measure: Attachment<HTMLElement>;
    enter?: Entrance | undefined;
    /** Animate removed work rows; virtual unmounts remain immediate. Evaluated when leaving. */
    exiting: () => boolean;
    children: Snippet;
  } = $props();

  const entrance = untrack(() => enter?.kind);
  const delay = untrack(() => (enter?.kind === "unfold" ? stagger(enter.order) : 0));

  function accordion(node: HTMLElement) {
    let active: TransitionConfig | undefined;

    // Defer zero-duration exits until Svelte has registered the whole each-block outro group.
    return (options?: { direction: "in" | "out" }) => {
      if (options?.direction === "out" ? !exiting() : entrance !== "expand" && !active) return { duration: 0 };

      // Reversing uses the original height while Svelte takes the current animation progress.
      return (active ??= expand(node, { instantReduced: true, overhang: true }));
    };
  }

  provideMemoryScope(
    untrack(() => key),
    untrack(() => memory),
  );
</script>

<article
  data-key={key}
  aria-posinset={position}
  aria-setsize={count}
  tabindex="-1"
  class={["min-w-0 rounded-lg focus-ring [contain:layout_style]", entrance && entrance !== "expand" && `t-${entrance}`]}
  style:--t-delay={delay ? `${delay}ms` : undefined}
  {@attach measure}
  transition:accordion
>
  {@render children()}
</article>
