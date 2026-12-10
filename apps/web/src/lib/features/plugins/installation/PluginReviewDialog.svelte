<script lang="ts">
  import type { PluginInstallation } from "./state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import PluginReviewSummary from "./PluginReviewSummary.svelte";

  let {
    item,
    repository,
    open = $bindable(false),
    switching,
    stale,
    safeMode,
    busy,
    message,
    onactivate,
    onexited,
  }: {
    item: PluginInstallation | undefined;
    repository: PluginInstallation["repository"];
    open?: boolean;
    switching: boolean;
    stale: boolean;
    safeMode: boolean;
    busy: boolean;
    message: string;
    onactivate: () => void;
    onexited: () => void;
  } = $props();

  const manifest = $derived(item?.package?.manifest);
</script>

<Dialog bind:open title="Review plugin" size="lg" stickyHeader dismissible={!busy} {onexited}>
  <PluginReviewSummary {item} {repository} {switching} {stale} {safeMode} {message} />

  {#snippet footer()}
    <DialogActions>
      <Button variant="secondary" data-autofocus disabled={busy} onclick={() => (open = false)}>
        {item?.enabled || safeMode ? "Close" : "Cancel"}
      </Button>
      {#if manifest && !item?.enabled && !safeMode}
        <Button variant="primary" loading={busy} disabled={stale} onclick={onactivate}>Activate plugin</Button>
      {/if}
    </DialogActions>
  {/snippet}
</Dialog>
