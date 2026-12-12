<script lang="ts">
  import type { ComponentProps, Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import MentionEditor from "#lib/features/mentions/MentionEditor.svelte";
  import { BOT_MENTION_TRIGGERS } from "../mention-sources.svelte.ts";
  import RoundButton from "./RoundButton.svelte";

  type EditorProps = Pick<
    ComponentProps<typeof MentionEditor>,
    | "value"
    | "mentions"
    | "editor"
    | "placeholder"
    | "quoteKey"
    | "disabled"
    | "sources"
    | "acceptChip"
    | "optionIcon"
    | "onpaste"
    | "onkeydown"
  >;

  type Action = Pick<ComponentProps<typeof RoundButton>, "label" | "tooltip" | "unavailable" | "busy" | "onclick">;

  let {
    value = $bindable(""),
    mentions = $bindable([]),
    editor = $bindable(),
    root = $bindable(),
    label = "Message",
    groupLabel = "Message composer",
    plus,
    send,
    beforeSend,
    top,
    status,
    expanded = false,
    keepEditorFocus = false,
    onkeydowncapture,
    class: className,
    ...field
  }: EditorProps & {
    label?: string;
    groupLabel?: string;
    root?: HTMLDivElement | undefined;
    plus?: Action | undefined;
    send: Action;
    beforeSend?: Snippet;
    top?: Snippet;
    status?: string | undefined;
    expanded?: boolean;
    keepEditorFocus?: boolean;
    onkeydowncapture?: (event: KeyboardEvent) => void;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  let multiline = $state(false);

  $effect(() => {
    const node = editor?.root;

    if (!node) return;

    const observer = new ResizeObserver(([entry]) => {
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
      multiline = !!entry && entry.contentRect.height > lineHeight + 1;
    });

    observer.observe(node);

    return () => observer.disconnect();
  });
</script>

<div
  bind:this={root}
  role="group"
  aria-label={groupLabel}
  data-expanded={multiline || expanded || undefined}
  {onkeydowncapture}
  class={[
    "grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1 rounded-[1.75rem] bg-white p-1.5 shadow-sm ring-1 ring-zinc-950/10 transition-[border-radius] duration-(--duration-fast) ease-(--ease-smooth-out) has-focus-visible:ring-zinc-950/20 data-expanded:items-end data-expanded:rounded-2xl motion-reduce:transition-none dark:bg-zinc-900 dark:shadow-none dark:ring-white/10 dark:has-focus-visible:ring-white/20",
    className,
  ]}
>
  {#if top}
    <div class="col-span-3 row-start-1 min-w-0 not-has-[>_*]:hidden">
      {@render top()}
    </div>
  {/if}
  {#if plus}
    <div class="col-start-1 row-start-3 flex">
      <RoundButton icon="plus" variant="secondary" {...plus} />
    </div>
  {/if}
  <MentionEditor
    {...field}
    id="{id}-message"
    {label}
    bind:value
    bind:mentions
    bind:editor
    triggers={BOT_MENTION_TRIGGERS}
    anchor={root}
    containerClass={[plus ? "col-start-2" : "col-span-2 col-start-1", "row-start-3"]}
    suggestionsClass="col-span-3 row-start-2 min-w-0 overflow-hidden rounded-t-3xl"
    class={[
      "max-h-[min(40dvh,16rem)] min-h-9 scroll-stable overflow-y-auto overscroll-contain px-2 py-1.5 text-base/6 sm:text-sm/6",
      field.disabled && "cursor-not-allowed",
    ]}
  />
  <div
    class="col-start-3 row-start-3 flex items-center gap-1 pointer-coarse:gap-3 sm:pointer-coarse:gap-4"
    onpointerdowncapture={(event) => {
      // Blurring the editor would dismiss its suggestions before the send click.
      if (keepEditorFocus) event.preventDefault();
    }}
  >
    {@render beforeSend?.()}
    <RoundButton icon="arrow-up" variant="primary" {...send} />
  </div>
  {#if status}
    <p role="status" class="col-span-3 row-start-4 px-3 py-2 text-sm text-zinc-500 dark:text-zinc-400">
      {status}
    </p>
  {/if}
</div>
