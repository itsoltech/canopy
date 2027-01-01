<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { jsonLimit, parseEvent, parseSamples, sampleLabel, sampleDetail } from "@canopy/domain/automation-testing";
  import { trackers } from "@canopy/domain/automation-choices";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { HttpError } from "#lib/shared/http.ts";
  import { listAutomationSamples } from "./api.ts";
  import type { PreviewState } from "./preview-state.svelte.ts";

  let { session, class: className }: { session: PreviewState; class?: ClassValue } = $props();
  const trigger = $derived(session.trigger);

  const service = $derived(
    trigger.kind === "issue" ? trackers.find((t) => t.value === session.event.provider)?.label : "GitHub",
  );

  const source = $derived(trigger.kind === "thread" ? "Project threads" : "From " + service);
  let file = $state<HTMLInputElement>();
  let json = $state("");
  let importing = $state(false);
  let reading = $state(false);
  let problem = $state("");
  let browsing = $state(false);
  let records = $state.raw<ReturnType<typeof parseSamples>>();
  let failed = $state("");
  let generation = 0;

  async function pick() {
    const selected = file?.files?.[0];

    if (!selected || !file) return;
    file.value = "";
    problem = "";

    if (selected.size > jsonLimit * 3 + 3) {
      problem = "Choose a JSON file with up to 65,536 characters.";

      return;
    }

    reading = true;

    try {
      json = await selected.text();
    } catch {
      problem = "Canopy couldn’t read the file. Choose another file or paste the JSON.";
    } finally {
      reading = false;
    }
  }

  function apply() {
    try {
      session.apply(parseEvent(trigger, json), "Imported JSON");
      importing = false;
    } catch (error) {
      problem = error instanceof Error ? error.message : "Check the JSON and try again.";
    }
  }

  async function browse() {
    const attempt = ++generation;
    failed = "";
    records = undefined;
    browsing = true;

    try {
      const data = await listAutomationSamples(JSON.stringify(trigger));

      if (generation === attempt) records = parseSamples(trigger, data);
    } catch (error) {
      if (generation === attempt)
        failed =
          error instanceof HttpError
            ? error.message
            : "Couldn’t load examples. Check this project’s connections and try again.";
    }
  }
</script>

<div class={["flex flex-wrap gap-2", className]}>
  <Button
    size="sm"
    icon="code-bracket"
    onclick={() => {
      json = session.json;
      problem = "";
      importing = true;
    }}>Import JSON</Button
  >
  {#if "projectId" in trigger}
    <Button size="sm" disabled={!trigger.projectId} onclick={browse}
      >{trigger.kind === "thread"
        ? "Load threads"
        : trigger.kind === "pull"
          ? "Load pull requests"
          : "Load issues"}</Button
    >
    {#if !trigger.projectId}<p class="text-sm/5 text-muted">Choose a project in the trigger to load examples.</p>{/if}
  {/if}
</div>
<Dialog title="Import JSON" bind:open={importing} dismissible={!reading}>
  <div class="grid min-w-0 grid-cols-1 gap-3">
    <p>Paste one JSON object or choose a file. Missing inputs stay blank.</p>
    <div class="flex items-center gap-2">
      <input hidden type="file" accept=".json,application/json,text/plain" bind:this={file} onchange={pick} />
      <Button size="sm" loading={reading} icon="folder-open" onclick={() => file?.click()}>Choose file</Button>
      <Button
        size="sm"
        variant="text"
        disabled={reading}
        onclick={() => {
          json = "";
          problem = "";
        }}>Clear</Button
      >
    </div>
    <Field label="Event JSON" error={problem}>
      <Textarea
        data-autofocus
        class="font-mono"
        rows={10}
        value={json}
        spellcheck={false}
        autocapitalize="off"
        disabled={reading}
        maxlength={jsonLimit + 1}
        oninput={(e) => {
          json = e.currentTarget.value;
          problem = "";
        }}
      />
    </Field>
  </div>
  {#snippet footer()}<DialogActions>
      <Button disabled={reading} onclick={() => (importing = false)}>Cancel</Button>
      <Button variant="primary" disabled={reading || !json.trim()} onclick={apply}>Apply JSON</Button>
    </DialogActions>{/snippet}
</Dialog>
<Dialog
  title={trigger.kind === "thread"
    ? "Choose a thread"
    : trigger.kind === "pull"
      ? "Choose a pull request"
      : "Choose an issue"}
  bind:open={browsing}
>
  <p class="mb-3">Preview uses current project data and simulates the trigger event.</p>
  {#if failed}<Alert tone="error">{failed}</Alert>
  {:else if !records}<p role="status">Loading examples…</p>
  {:else if !records.rows.length && !records.skipped}<p>No records found for this project.</p>
  {:else}
    {#if records.skipped}<p>Canopy skipped unsupported records. Use JSON to enter their fields manually.</p>{/if}
    <ul class="divide-y divide-zinc-950/10 dark:divide-white/10">
      {#each records.rows as record, i (i)}
        <li>
          <button
            type="button"
            class="grid w-full grid-cols-1 gap-1 rounded-md p-2 text-left wrap-anywhere hover:bg-panel"
            onclick={() => {
              session.apply(record, source);
              browsing = false;
            }}
          >
            <span class="font-medium">{sampleLabel(record)}</span>
            <span class="text-sm/5 text-muted">{sampleDetail(record)}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#snippet footer()}<DialogActions>
      <Button onclick={() => (browsing = false)}>Cancel</Button>
      <Button icon="arrow-path" disabled={!failed && !records} onclick={browse}>Refresh</Button>
    </DialogActions>{/snippet}
</Dialog>
