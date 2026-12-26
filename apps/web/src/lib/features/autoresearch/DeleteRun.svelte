<script lang="ts">
  import type { ResearchRun } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { rejection, type ResearchApi } from "./api.ts";

  let {
    api,
    run,
    disabled,
    class: className,
  }: { api: ResearchApi; run: ResearchRun; disabled: boolean; class?: ClassValue } = $props();

  let open = $state(false);
  let busy = $state(false);
  let error = $state("");
  const finished = $derived(run.status === "completed" || run.status === "stopped" || run.status === "failed");

  async function remove() {
    if (!finished || disabled || busy || !open) return;
    busy = true;
    error = "";

    try {
      await api.remove(run.id);
    } catch (cause) {
      const message = cause instanceof Error && rejection(cause);
      error =
        message === "Choose a research action." || message === "Choose a scenario action."
          ? "This gateway can’t delete runs. Update Canopy on the gateway and try again."
          : message || "Could not confirm deletion. Check the connection and refresh recent runs before trying again.";
      busy = false;
    }
  }
</script>

{#if finished}
  <Button
    size="sm"
    variant="danger"
    icon="trash"
    class={className}
    disabled={disabled || busy}
    onclick={() => {
      error = "";
      open = true;
    }}>Delete run</Button
  >
  <Dialog
    title="Delete run?"
    description={[formatLocalDateTime(new Date(run.createdAt)), run.workerName].filter(Boolean).join(" · ")}
    bind:open
    dismissible={!busy}
  >
    <div class="grid min-w-0 grid-cols-1 gap-3 text-base/6 wrap-anywhere sm:text-sm/6">
      <p class="line-clamp-3 font-medium" title={run.config.question}>{run.config.question}</p>
      <p>
        Canopy permanently deletes this run’s history, hypotheses and report. It also deletes any agent threads and
        transcripts created for this run. You can’t undo this.
      </p>
      <p>Canopy keeps the planning thread, conversations you continued yourself and threads you forked from.</p>
      <p>
        Canopy queues unused private files for deletion. Files shared with other runs, restored copies and original
        project files stay on disk.
      </p>
    </div>
    {#snippet footer()}
      {#if error}<Alert tone="error" class="mb-3">{error}</Alert>{/if}
      <DialogActions>
        <Button data-autofocus disabled={busy} onclick={() => (open = false)}>Cancel</Button>
        <Button variant="danger" loading={busy} {disabled} onclick={remove}>Delete run</Button>
      </DialogActions>
    {/snippet}
  </Dialog>
{/if}
