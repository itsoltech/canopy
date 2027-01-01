<script lang="ts">
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import {
    captureScenario,
    evaluateScenario,
    parseEvent,
    scenarioLimit,
    type Scenario,
  } from "@canopy/domain/automation-testing";
  import type { FlowGraph } from "@canopy/domain/automations";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { HttpError } from "#lib/shared/http.ts";
  import { listAutomationScenarios, saveAutomationScenarios } from "./api.ts";
  import type { PreviewState } from "./preview-state.svelte.ts";

  let {
    session,
    flow,
    automationId,
    class: className,
  }: { session: PreviewState; flow: FlowGraph; automationId: string; class?: ClassValue } = $props();

  let data = $state.raw<ui.AutomationScenarios>();
  let loading = $state(false);
  let saving = $state(false);
  let open = $state(false);
  let mode = $state<"list" | "save" | "delete">("list");
  let selected = $state.raw<Scenario>();
  let name = $state("");
  let problem = $state("");
  const labels = { match: "Path matches", changed: "Path changed", incompatible: "Different trigger" };
  const entries = $derived(data?.scenarios ?? []);
  const results = $derived(entries.map((row) => ({ row, status: evaluateScenario(row, flow, session.trigger) })));
  const changed = $derived(results.filter((result) => result.status === "changed").length);

  const current = $derived(
    results.find(
      ({ row }) =>
        row.name === session.selected?.name &&
        row.eventJson === session.selected.eventJson &&
        row.expectedPath === session.selected.expectedPath,
    ),
  );

  const full = $derived(entries.length >= scenarioLimit);

  async function refresh() {
    if (loading || saving) return;
    loading = true;
    problem = "";

    try {
      data = await listAutomationScenarios(automationId);
    } catch {
      problem = "Couldn’t load scenarios. Check your connection and gateway version.";
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void refresh();
  });

  function show(next: typeof mode, entry?: Scenario) {
    if (data) problem = "";
    selected = entry;
    name = entry?.name ?? "";
    mode = next;
    open = true;
  }

  function use(row: Scenario) {
    session.apply(parseEvent(session.trigger, row.eventJson), row.name, row);
    open = false;
  }

  async function write() {
    if (!data || saving || loading) return;
    let scenario: Scenario | undefined;
    const remaining = entries.filter((row) => row !== selected);

    if (mode === "save") {
      try {
        scenario = captureScenario(name, flow, session.trigger, session.event);
      } catch (error) {
        problem = error instanceof Error ? error.message : "Check the scenario name and inputs.";

        return;
      }

      if (remaining.some((row) => row.name.toLowerCase() === name.trim().toLowerCase())) {
        problem = "A scenario already has this name. Choose another name.";

        return;
      }
    }

    saving = true;
    problem = "";

    try {
      data = await saveAutomationScenarios({
        automationId,
        revision: data.revision,
        scenarios: scenario ? [scenario, ...remaining] : remaining,
      });

      if (scenario) use(scenario);
      else {
        if (session.selected?.name === selected?.name) session.apply(session.event, "Test data");
        show("list");
      }
    } catch (error) {
      problem =
        error instanceof HttpError
          ? error.message
          : "Couldn’t confirm the change. Reload scenarios before trying again.";
    } finally {
      saving = false;
    }
  }
</script>

<div class={["grid min-w-0 grid-cols-1 gap-2", className]}>
  <div class="flex flex-wrap gap-2">
    <Button size="sm" {loading} onclick={() => show("list")}
      >View scenarios{entries.length ? " (" + entries.length + ")" : ""}</Button
    >
    <Button size="sm" disabled={!data || loading || (!current && full)} onclick={() => show("save", current?.row)}
      >{current ? "Update scenario" : "Save scenario"}</Button
    >
  </div>
  {#if current}<p class="text-sm/5 text-muted" role="status">
      {session.edited ? "Unsaved inputs" : labels[current.status]}
    </p>
  {:else if data && session.selected}<p class="text-sm/5 text-muted">
      The saved scenario changed or was deleted. Open the list to check it.
    </p>
  {:else if changed}<p class="text-sm/5 text-muted">
      {changed === 1 ? "1 saved path changed." : changed + " saved paths changed."}
    </p>
  {:else if !data && problem && !open}<p class="text-sm/5 text-muted">
      Choose View scenarios to try loading saved tests again.
    </p>{/if}
</div>

<Dialog
  title={mode === "list"
    ? "Saved scenarios"
    : mode === "delete"
      ? "Delete scenario?"
      : selected
        ? "Update scenario"
        : "Save scenario"}
  bind:open
  dismissible={!saving}
>
  <div class="grid min-w-0 grid-cols-1 gap-3">
    {#if mode === "list"}
      <p>Select a scenario to preview it. Each result compares this draft’s steps and branches with the saved path.</p>
      {#if !entries.length && data}<p class="text-muted">
          No scenarios yet. Save your inputs to test this path again.
        </p>{/if}
      <ul class="divide-y divide-zinc-950/10 dark:divide-white/10">
        {#each results as { row, status } (row.name)}
          <li class="flex items-center gap-2 py-1">
            <button
              type="button"
              class="grid min-w-0 flex-1 grid-cols-1 rounded-md p-2 text-left wrap-anywhere enabled:hover:bg-panel"
              disabled={status === "incompatible" || loading}
              onclick={() => use(row)}
            >
              <span class="font-medium">{row.name}</span>
              <span class="text-sm/5 text-muted">{labels[status]}</span>
            </button>
            <IconButton
              icon="trash"
              label={"Delete " + row.name}
              disabled={loading}
              onclick={() => show("delete", row)}
            />
          </li>
        {/each}
      </ul>
      {#if full}<p>Delete a scenario to save another. Each workflow can have up to 20.</p>{/if}
    {:else if mode === "save"}
      <Field label="Scenario name"
        ><Input
          data-autofocus
          bind:value={name}
          maxlength={80}
          placeholder="High priority bug"
          disabled={saving}
        /></Field
      >
      <p>
        Canopy saves the inputs below and the current path on your gateway. Remove secrets and private details first.
      </p>
      <pre
        class="max-h-56 overflow-auto rounded-md bg-panel p-3 font-mono text-sm/5 wrap-anywhere whitespace-pre-wrap">{session.json}</pre>
    {:else}
      <p class="wrap-anywhere">Delete “{selected?.name}” from this workflow on all devices?</p>
    {/if}
    {#if problem}<Alert tone="error">{problem}</Alert>{/if}
  </div>
  {#snippet footer()}<DialogActions>
      {#if mode === "list"}
        <Button icon="arrow-path" {loading} onclick={refresh}>Reload</Button>
        <Button variant="primary" disabled={!data || loading || full} onclick={() => show("save")}>Save as new</Button>
      {:else}
        <Button disabled={saving} onclick={() => show("list")}>Back to list</Button>
        <Button
          variant={mode === "delete" ? "danger" : "primary"}
          loading={saving}
          disabled={mode === "save" && !name.trim()}
          onclick={write}
          >{mode === "delete" ? "Delete scenario" : selected ? "Update scenario" : "Save scenario"}</Button
        >
      {/if}
    </DialogActions>{/snippet}
</Dialog>
