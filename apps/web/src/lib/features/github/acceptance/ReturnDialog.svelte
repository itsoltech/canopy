<script lang="ts">
  import type { github } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { stateLook } from "./evidence.ts";

  let {
    gaps,
    busy,
    error,
    onreturn,
    onclose,
    class: className,
  }: {
    gaps: github.AcceptanceCriterion[];
    busy: boolean;
    error: string;
    onreturn: (ids: string[]) => Promise<boolean>;
    onclose: () => void;
    class?: ClassValue;
  } = $props();

  let open = $state(true);
  let selected = $state<string[]>([]);
</script>

<Dialog
  bind:open
  title="Return for changes"
  description="Canopy adds the selected criteria to your thread draft. Edit it before sending."
  dismissible={!busy}
  onexited={onclose}
  class={className}
>
  <div class="grid gap-3">
    {#each gaps as gap (gap.id)}
      <Checkbox
        name="criterion"
        value={gap.id}
        label={gap.requirement}
        description={stateLook(gap.state).label}
        disabled={busy}
        class="min-w-0 wrap-anywhere"
        bind:checked={
          () => selected.includes(gap.id),
          (checked) => (selected = checked ? [...selected, gap.id] : selected.filter((id) => id !== gap.id))
        }
      />
    {/each}
    {#if error}<Alert>{error}</Alert>{/if}
  </div>
  {#snippet footer()}
    <DialogActions>
      <Button variant="ghost" disabled={busy} onclick={() => (open = false)}>Cancel</Button>
      <Button
        variant="primary"
        disabled={!selected.length}
        loading={busy}
        onclick={async () => {
          if (await onreturn(selected)) open = false;
        }}>Return for changes</Button
      >
    </DialogActions>
  {/snippet}
</Dialog>
