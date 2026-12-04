<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import CodeView from "#lib/shared/ui/code/CodeView.svelte";
  import { languageOfPath } from "#lib/shared/ui/code/languages.ts";
  import { diffLineLabel } from "./diff-comment.ts";
  import type { DiffComment } from "./diff-drafts.svelte.ts";

  let {
    comment,
    inputId,
    stale,
    locked,
    onedit,
    onremove,
    class: className,
  }: {
    comment: DiffComment;
    inputId: string;
    stale: boolean;
    locked: boolean;
    onedit: (text: string) => void;
    onremove: () => void;
    class?: ClassValue;
  } = $props();

  const slash = $derived(comment.path.lastIndexOf("/"));
  const name = $derived(comment.path.slice(slash + 1));
  const parent = $derived(comment.path.slice(0, slash + 1));
  const range = $derived(diffLineLabel(comment));
  const empty = $derived(!locked && !comment.text.trim());
  let canScrollRight = $state(false);

  function watchCodeOverflow(node: HTMLElement) {
    const scroller = node.querySelector<HTMLElement>(".code-surface");
    const content = scroller?.querySelector("pre[data-select-content]");

    if (!scroller || !content) return;

    const updateEdge = () => {
      canScrollRight = scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 1;
    };

    const observer = new ResizeObserver(updateEdge);
    observer.observe(scroller);
    observer.observe(content);
    scroller.addEventListener("scroll", updateEdge, { passive: true });
    updateEdge();

    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", updateEdge);
    };
  }
</script>

<section class={["@container/review-comment min-w-0 rounded-xl border border-divider", className]}>
  <div class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 rounded-t-xl bg-panel px-3 py-3 sm:px-4">
    <div class="col-span-2 min-w-0 sm:col-span-1">
      <h3 class="font-mono text-sm/5 font-semibold wrap-anywhere select-text">{name}</h3>
      {#if parent}<p class="font-mono text-xs/5 wrap-anywhere text-muted select-text">{parent}</p>{/if}
    </div>
    <p class="col-start-1 row-start-2 self-center text-xs/5 font-medium text-muted">
      {range}{stale ? " · Earlier changes" : ""}
    </p>
    <Button
      size="sm"
      variant="ghost"
      class="col-start-2 row-start-2 justify-self-end sm:row-start-1"
      disabled={locked}
      onclick={onremove}>Remove comment</Button
    >
  </div>
  <div class="grid min-w-0 border-t border-divider @2xl/review-comment:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
    <div
      class="source relative min-w-0 overflow-hidden bg-canvas @2xl/review-comment:rounded-bl-xl @2xl/review-comment:border-r @2xl/review-comment:border-divider"
      {@attach watchCodeOverflow}
    >
      <CodeView
        code={comment.source}
        lang={languageOfPath(comment.path)}
        label={range}
        start={comment.line}
        max={512}
        fill
        class="h-48 sm:h-52"
      />
      {#if canScrollRight}
        <div
          aria-hidden="true"
          class="code-overflow-edge pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-canvas to-transparent"
        ></div>
      {/if}
    </div>
    <div class="flex min-w-0 flex-col gap-2 border-t border-divider px-3 py-3 sm:px-4 @2xl/review-comment:border-t-0">
      <label for={inputId} class="text-base font-medium sm:text-sm">Comment</label>
      <Textarea
        id={inputId}
        name={`review-comment-${comment.id}`}
        rows={3}
        maxlength={4000}
        class="min-h-24 flex-1"
        disabled={locked}
        aria-invalid={empty || undefined}
        aria-describedby={empty ? `${inputId}-error` : undefined}
        value={comment.text}
        oninput={(event) => onedit(event.currentTarget.value)}
      />
      {#if empty}<p id={`${inputId}-error`} class="text-sm text-rose-700 sm:text-xs dark:text-rose-300">
          Write a comment or remove it.
        </p>{/if}
    </div>
  </div>
</section>

<style>
  .source :global(.code-surface) {
    border-radius: 0;
    background-color: transparent;
    scrollbar-gutter: auto;
  }

  .source :global(.code-surface:focus-visible) {
    outline-offset: -2px;
  }
</style>
