<script lang="ts">
  import type { ResearchRun } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { rejection, type ResearchApi } from "./api.ts";

  let {
    api,
    run,
    blocked,
    class: className,
  }: { api: ResearchApi; run: ResearchRun; blocked: boolean; class?: ClassValue } = $props();

  let text = $state("");
  let sending = $state(false);
  let queued = $state(false);
  let issue = $state("");
  const queue = $derived(run.queuedHypotheses ?? []);
  const available = $derived((run.status === "running" || run.status === "paused") && run.phase !== "report");

  async function enqueue() {
    const hypothesis = text.trim();

    if (!available || sending || blocked || !hypothesis) return;
    sending = true;
    issue = "";
    queued = false;

    try {
      await api.enqueue(run.id, hypothesis);
      text = "";
      queued = true;
    } catch (cause) {
      issue =
        (cause instanceof Error && rejection(cause)) ||
        "Could not confirm delivery. Check the run before adding the hypothesis again.";
    } finally {
      sending = false;
    }
  }
</script>

{#if available || queue.length}
  <Disclosure class={["min-w-0", className]} summaryClass="py-1 font-medium">
    {#snippet summary()}
      {available ? "Queue a hypothesis" : "Unused hypotheses"}
      {#if queue.length}<span class="text-muted tabular-nums"> ({queue.length.toLocaleString()})</span>{/if}
    {/snippet}
    <div class="grid min-w-0 grid-cols-1 gap-3 pt-2">
      {#if queue.length}
        <ol
          class="grid max-h-56 list-decimal gap-2 overflow-y-auto overscroll-contain pl-6 text-sm/5 text-muted tabular-nums select-text"
        >
          {#each queue as hypothesis}<li class="whitespace-pre-wrap">{hypothesis}</li>{/each}
        </ol>
      {/if}
      {#if available}
        <Field label="Hypothesis" description="The run can end before it tests every hypothesis.">
          <Textarea
            name="hypothesis"
            maxlength={1000}
            rows={2}
            readonly={sending}
            bind:value={text}
            oninput={() => (queued = false)}
          />
        </Field>
        {#if issue}<Alert tone="error">{issue}</Alert>{/if}
        <div class="flex flex-wrap items-center gap-3">
          <Button size="sm" icon="plus" loading={sending} disabled={blocked || !text.trim()} onclick={enqueue}
            >Add to queue</Button
          >
          {#if queued}<p role="status" class="text-sm/5 text-muted">Hypothesis queued</p>{/if}
        </div>
      {/if}
    </div>
  </Disclosure>
{/if}
