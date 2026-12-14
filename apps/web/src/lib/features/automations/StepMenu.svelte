<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { getEditor } from "./canvas.svelte.ts";
  import { actions, icons, names, type Port } from "@canopy/domain/automation-editor";

  let {
    id,
    port,
    insert = false,
    compact = false,
    class: className,
  }: {
    id: string;
    port: Port;
    insert?: boolean;
    compact?: boolean;
    class?: ClassValue;
  } = $props();

  const editor = getEditor();
  const action = $derived(insert ? "Insert step" : "Add step");
  const label = $derived(port === "next" ? action : action + (port === "yes" ? " if yes" : " if no"));
  const disabled = $derived(editor.canvas.nodes.length >= 40);
</script>

<div class={["nodrag nopan", className]}>
  <DropdownMenu {label} placement={compact ? "bottom" : "bottom-end"} sheet class="w-52">
    {#snippet trigger(props)}
      {#if compact}
        <IconButton {...props} icon="plus" {label} {disabled} size="sm" />
      {:else}
        <Button {...props} icon="plus" size="xs" variant="ghost" aria-label={label} {disabled}>{action}</Button>
      {/if}
    {/snippet}
    {#each actions as kind (kind)}
      <MenuItem icon={icons[kind]} onselect={() => editor.add(id, port, kind)}>{names[kind]}</MenuItem>
    {/each}
  </DropdownMenu>
</div>
