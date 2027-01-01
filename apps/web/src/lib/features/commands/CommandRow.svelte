<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { formatAge } from "#lib/shared/format.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import HighlightedText from "#lib/shared/ui/HighlightedText.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Kbd from "#lib/shared/ui/Kbd.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import type { PaletteEntry } from "./palette.ts";
  import { paletteRowClass, paletteRowIconClass } from "./palette-style.ts";

  /**
   * One option of the command palette's listbox. A command with `href` is a real link (`<a role="option">`:
   * the router, a new tab with a modifier, whatever handles links); others are plain options. Keys reach it
   * through the input (`aria-activedescendant`); the pointer highlights on move and chooses on click.
   * Thread rows have a second line (project · worker · provider) and their age on the right.
   */
  let {
    id,
    entry,
    active,
    position,
    total,
    onchoose,
    onpoint,
    class: className,
  }: {
    id: string;
    entry: PaletteEntry;
    active: boolean;
    position?: number | undefined;
    total?: number | undefined;
    onchoose: (event: MouseEvent) => void;
    onpoint: () => void;
    class?: ClassValue;
  } = $props();

  const command = $derived(entry.command);
  const thread = $derived(command.thread);

  const rowClass = paletteRowClass;
</script>

{#snippet body()}
  {#if command.projectName}
    <ProjectMark
      name={command.projectName}
      kind={command.projectKind}
      color={command.projectColor}
      imageBase64={command.projectImageBase64}
    />
  {:else if command.icon}
    <Icon name={command.icon} class={paletteRowIconClass} />
  {:else if !thread}
    <span class="size-4 shrink-0" aria-hidden="true"></span>
  {/if}
  <span class="grid min-w-0 flex-1 gap-0.5">
    <span class="truncate">
      {#if entry.parent}<span class="text-zinc-500 dark:text-zinc-400"
          >{entry.parent.title}<span aria-hidden="true">{" › "}</span><span class="sr-only">{": "}</span></span
        >{/if}<HighlightedText text={command.title} indices={entry.indices} />
    </span>
    {#if command.detail}<span class="truncate text-xs/5 text-zinc-500 dark:text-zinc-400">{command.detail}</span>{/if}
    {#if thread}
      <span class="flex min-w-0 items-center gap-1.5 text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">
        <ProjectMark
          name={thread.projectName}
          kind={thread.projectKind}
          color={thread.projectColor}
          imageBase64={thread.projectImageBase64}
          class="size-3.5 text-[0.5rem]/none"
        />
        <span class="min-w-0 truncate"
          >{thread.projectName}<span class="text-zinc-400 dark:text-zinc-500">{" · "}</span>{thread.workerName}</span
        >
        {#if thread.provider}<ProviderIcon
            provider={thread.provider}
            agentId={thread.acpAgent?.agentId}
            label={thread.acpAgent?.label}
            class="size-3 opacity-70"
          />{/if}
      </span>
    {/if}
  </span>
  {#if command.checked}<Icon name="check" class="text-brand-600 dark:text-brand-400" label="Current" />{/if}
  {#if command.hotkey}<Kbd hotkey={command.hotkey} />{/if}
  {#if thread?.activityAt}<span
      class="shrink-0 self-start text-sm/6 text-zinc-500 tabular-nums sm:text-xs/5 dark:text-zinc-400"
      >{formatAge(thread.activityAt, clock.now)}</span
    >{/if}
  {#if command.children}<Icon name="chevron-right" class="fill-zinc-400 dark:fill-zinc-500" />{/if}
{/snippet}

<!-- Options are not focusable: focus stays in the input (combobox pattern); a click chooses. -->
{#if command.href && !command.disabled}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <a
    {id}
    href={command.href}
    role="option"
    aria-posinset={position}
    aria-setsize={total}
    tabindex="-1"
    aria-selected={active}
    data-active={active || undefined}
    class={[rowClass, command.muted && "opacity-50", className]}
    onpointerdown={(event) => event.preventDefault()}
    onpointermove={onpoint}
    onclick={onchoose}
  >
    {@render body()}
  </a>
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    {id}
    role="option"
    aria-posinset={position}
    aria-setsize={total}
    tabindex="-1"
    aria-selected={active}
    aria-disabled={command.disabled || undefined}
    data-active={active || undefined}
    class={[rowClass, command.muted && "opacity-50", className]}
    onpointerdown={(event) => event.preventDefault()}
    onpointermove={onpoint}
    onclick={onchoose}
  >
    {@render body()}
  </div>
{/if}
