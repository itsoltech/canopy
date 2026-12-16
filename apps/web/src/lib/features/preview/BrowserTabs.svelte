<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { AgentPreviewInputSchema, type AgentPreviewInput, type AgentPreviewTarget } from "@canopy/contracts";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { hoverFocus } from "#lib/shared/ui/menu.ts";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import type { ClassValue } from "svelte/elements";

  let {
    targets,
    targetId,
    enabled,
    oninput,
    class: className,
  }: {
    targets: AgentPreviewTarget[];
    targetId: string;
    enabled: boolean;
    oninput: (input: AgentPreviewInput) => void;
    class?: ClassValue;
  } = $props();

  let open = $state(false);
  const focusClose = hoverFocus(() => {});

  // Up and Down still choose tabs. Closing one requires moving right to its own button.
  function navigateRow(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    if (event.key === "ArrowRight") {
      event.currentTarget.querySelector<HTMLButtonElement>("[data-close-tab]")?.focus();
    } else if (["ArrowLeft", "ArrowUp", "ArrowDown"].includes(event.key)) {
      event.currentTarget.querySelector<HTMLButtonElement>("[data-menu-item]")?.focus();
    } else return;

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.preventDefault();
  }

  function send(kind: "tab" | "close-tab", text: string) {
    if (!enabled) return;
    open = false;
    oninput(create(AgentPreviewInputSchema, { kind, text }));
  }
</script>

{#if targets.length > 1}
  <DropdownMenu
    bind:open
    label="Browser tabs"
    placement="bottom-end"
    class={["w-72 max-w-[calc(100vw-2rem)]", className]}
  >
    {#snippet trigger(props)}
      <button
        type="button"
        class="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-zinc-600 tabular-nums focus-ring not-disabled:hover:bg-zinc-950/5 disabled:opacity-50 aria-expanded:bg-zinc-950/5 sm:h-7 dark:text-zinc-400 dark:not-disabled:hover:bg-white/10 dark:aria-expanded:bg-white/10"
        aria-label={`Browser tabs: ${targets.length} open`}
        disabled={!enabled}
        {...props}
        {@attach tooltip(`${targets.length} tabs open`)}
      >
        <Icon name="queue-list" />{targets.length}
        <TouchTarget />
      </button>
    {/snippet}
    {#each targets as target (target.id)}
      <div class="flex items-center pointer-coarse:min-h-12" onkeydowncapture={navigateRow}>
        <MenuItem
          class="min-w-0 flex-1"
          current={target.id === targetId}
          disabled={!enabled}
          onselect={() => send("tab", target.id)}>{target.label}</MenuItem
        >
        {#if target.canCloseTab}
          <div class="grid shrink-0 place-items-center pointer-coarse:size-12">
            <IconButton
              icon="x-mark"
              label={`Close tab “${target.label}”`}
              tooltipText="Close tab"
              role="menuitem"
              tabindex={-1}
              data-close-tab
              disabled={!enabled}
              aria-disabled={!enabled || undefined}
              onpointermove={focusClose}
              onclick={() => send("close-tab", target.id)}
            />
          </div>
        {/if}
      </div>
    {/each}
  </DropdownMenu>
{/if}
