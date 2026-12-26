<script lang="ts">
  import { tips } from "@canopy/client-state/discovery/tips";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";

  let {
    onhide,
    hideLabel = tips.hide,
    ondisabled,
  }: {
    onhide?: () => void;
    hideLabel?: string;
    ondisabled?: () => void;
  } = $props();

  const settings = useSettings();
  let open = $state(false);

  async function disable() {
    open = false;
    await settings.updateGeneral({ tipsAndExamples: false });

    if (settings.tipsEnabled) toast(tips.failed, { tone: "error" });
    else if (document.activeElement === document.body) ondisabled?.();
  }
</script>

{#if settings.tipsEnabled}
  <DropdownMenu label={tips.options} placement="bottom-end" sheet>
    {#snippet trigger(props)}<IconButton
        size="sm"
        label={tips.options}
        icon="ellipsis-horizontal"
        {...props}
      />{/snippet}
    {#if onhide}<MenuItem onselect={onhide}>{hideLabel}</MenuItem>{/if}
    <MenuItem onselect={() => (open = true)}>{tips.disable}</MenuItem>
  </DropdownMenu>
  {#if open}
    <Dialog bind:open title={tips.disable + "?"}>
      <p class="text-base/6 text-pretty text-muted sm:text-sm/6">{tips.confirm}</p>
      {#snippet footer()}
        <DialogActions>
          <Button data-autofocus onclick={() => (open = false)}>Cancel</Button>
          <Button variant="primary" onclick={() => void disable()}>{tips.disable}</Button>
        </DialogActions>
      {/snippet}
    </Dialog>
  {/if}
{/if}
