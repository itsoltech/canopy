<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { UpdatesState } from "./updates.svelte.ts";

  let {
    worker,
    updates,
    hint,
    class: className,
  }: { worker: ui.WorkerUpdate; updates: UpdatesState; hint: string; class?: ClassValue } = $props();

  // A running Update all can itself be waiting for this worker.
  const disabled = $derived(!updates.writable || !!updates.pending);
  let commandId = $state("");

  function confirm() {
    if (disabled || !commandId || commandId !== worker.forceUpdateCommandId) return;

    void updates.manage({
      action: "force_worker",
      workerId: worker.workerId,
      workerUpdateCommandId: commandId,
      confirmRestart: true,
    });
    commandId = "";
  }
</script>

<IconButton
  icon="bolt"
  size="sm"
  class={className}
  label="Update now"
  aria-description={worker.name}
  tooltipText={hint ? `Update now · ${hint}` : undefined}
  aria-haspopup="dialog"
  loading={updates.pending === worker.workerId}
  {disabled}
  onclick={() => (commandId = worker.forceUpdateCommandId)}
/>
<Dialog bind:open={() => !!commandId, (open) => !open && (commandId = "")} title={`Update “${worker.name}” now?`}>
  <div class="grid gap-3 text-base/6 text-pretty text-muted sm:text-sm/6">
    <p>By default, Canopy waits for active work to finish.</p>
    <p>
      Updating now interrupts active threads on this worker. It also interrupts their nested subagents, even on other
      workers. Unfinished changes may remain.
    </p>
    <p>
      After a successful update, Canopy automatically sends a follow-up to eligible interrupted threads. It asks agents
      to check progress before continuing.
    </p>
  </div>
  <DialogActions class="mt-5">
    <Button data-autofocus onclick={() => (commandId = "")}>Keep waiting</Button>
    <Button variant="danger" {disabled} onclick={confirm}>Update now</Button>
  </DialogActions>
</Dialog>
