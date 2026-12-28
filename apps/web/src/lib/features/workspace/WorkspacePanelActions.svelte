<script lang="ts" module>
  import { tick } from "svelte";
  import type { ThreadWorkspace } from "./thread-workspace.svelte.ts";

  export const panelModes = [
    { value: "files", label: "Files", hint: "Open files" },
    { value: "diff", label: "Diff", hint: "Review Git changes" },
    { value: "preview", label: "Preview", hint: "Open preview" },
    { value: "model", label: "3D", hint: "Show agent’s 3D model" },
    { value: "creative", label: "Creative", hint: "Open the creative timeline" },
  ] as const;

  /** Opening and closing the dock replaces the switch. Follow it for keyboard users. */
  export async function focusPanelSwitch(returnMode?: ThreadWorkspace["panelMode"]) {
    if (!document.activeElement?.matches(":focus-visible")) return;
    const frame = document.activeElement.closest(".t-panel-column");

    if (!frame) return;
    await tick();

    const selector = returnMode
      ? "[data-open-panel]"
      : "[data-workspace-panel-header] :is([aria-pressed=true], [aria-haspopup=menu])";

    const choices = [...frame.querySelectorAll<HTMLButtonElement>(selector)].filter((item) => item.checkVisibility());

    (choices.find((item) => item.dataset["openPanel"] === returnMode) ?? choices[0])?.focus({ preventScroll: true });
  }
</script>

<script lang="ts">
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";

  /** The starting thread reserves the same slots with disabled controls. */
  let { workspace, worktreeRemoved }: { workspace?: ThreadWorkspace; worktreeRemoved?: boolean } = $props();

  const modes = $derived(
    panelModes.filter((mode) => {
      if (mode.value === "creative") return workspace?.creative.latest && !worktreeRemoved;

      return mode.value !== "model" || (workspace?.models.latest && !worktreeRemoved);
    }),
  );

  function open(mode: ThreadWorkspace["panelMode"]) {
    if (!workspace) return;

    if (mode === "model" || mode === "creative") workspace.panelMode = mode;
    else workspace.showPanel(mode);

    if (workspace.filesOpen) void focusPanelSwitch();
  }
</script>

<!-- The docked panel owns the mode switch and close button while it is open. -->
{#if !workspace?.filesOpen}
  <div
    class="flex shrink-0 items-center sm:not-first:before:mx-2 sm:not-first:before:h-4 sm:not-first:before:w-px sm:not-first:before:bg-divider"
  >
    <div role="group" aria-label="Side panel" class="flex items-center @max-[32rem]/workspace-bar:hidden">
      {#each modes as mode (mode.value)}
        <Button
          size="sm"
          variant="ghost"
          disabled={!workspace}
          data-open-panel={mode.value}
          onclick={() => open(mode.value)}
          {@attach tooltip(mode.hint, { placement: "bottom" })}>{mode.label}</Button
        >
      {/each}
    </div>
    <div class="@min-[32rem]/workspace-bar:hidden">
      <DropdownMenu label="Side panel" placement="bottom-end" sheet>
        {#snippet trigger(props)}
          <IconButton
            size="sm"
            icon="panel-right"
            data-open-panel=""
            label="Side panel"
            disabled={!workspace}
            {...props}
          />
        {/snippet}
        {#each modes as mode (mode.value)}
          <MenuItem onselect={() => open(mode.value)}>{mode.label}</MenuItem>
        {/each}
      </DropdownMenu>
    </div>
  </div>
{/if}
