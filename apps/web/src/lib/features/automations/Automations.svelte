<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { JsonValue } from "@canopy/domain";
  import { draft, starters, type Draft } from "@canopy/domain/automation-editor";
  import { decodeGraph, isTrigger } from "@canopy/domain/automations";
  import { SvelteFlowProvider } from "@xyflow/svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import ScheduledTasks from "#lib/features/schedules/ScheduledTasks.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { takeTurnMessage } from "#lib/features/threads/turn-editor-seed.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import { deleteAutomation, listAutomations, runAutomation, saveAutomation } from "./api.ts";
  import Editor from "./Editor.svelte";
  import WorkflowRow from "./WorkflowRow.svelte";
  import Templates from "./Templates.svelte";

  let { schedules, class: className }: { schedules: JsonValue; class?: ClassValue } = $props();
  const gateway = useGatewayCapabilities();
  const settings = useSettings();
  let items = $state.raw<ui.Automation[]>([]);

  let editing = $state.raw<{
    initial: Draft;
    item?: ui.Automation;
    runs?: boolean;
    message?: ReturnType<typeof takeTurnMessage>;
  }>();

  let creating = $state(false);
  let confirm = $state.raw<{ item: ui.Automation; action: "Delete" | "Run" }>();
  let busy = $state("");
  let problem = $state("");
  let loadProblem = $state("");
  let refreshing = $state(false);
  let loaded = $state(false);
  let generation = 0;
  let now = $state(Date.now());

  $effect.pre(() => {
    if (editing?.message && editing.message.scope !== gateway?.clientPreferencesScope) editing = undefined;
  });

  // Consume each editor link once so returning to Automations shows the list.
  $effect(() => {
    const url = new URL(page.url.href);
    const template = url.searchParams.get("template");
    const task = url.searchParams.get("new") === "task";

    if ((template === null && !task) || page.shallow || busy) return;
    const starter = template === "blank" ? template : starters.find(({ id }) => id === template)?.id;

    if (starter || task) {
      confirm = undefined;
      const message = starter === "blank" ? takeTurnMessage("automation", gateway?.clientPreferencesScope) : undefined;
      editing = starter ? { initial: draft(starter), message } : undefined;
      creating = !starter;
    }

    url.searchParams.delete("template");

    if (task) url.searchParams.delete("new");
    void goto(url, { replace: true, reset: false, state: page.state });
  });

  async function refresh() {
    if (busy) return;
    const token = ++generation;
    refreshing = true;

    try {
      const latest = await listAutomations();

      if (token !== generation) return;
      items = latest;
      now = Date.now();
      loadProblem = "";
    } catch {
      if (token === generation) loadProblem = "Couldn’t load workflows. Refresh to try again.";
    } finally {
      if (token === generation) {
        loaded = true;
        refreshing = false;
      }
    }
  }

  onMount(() => {
    void refresh();

    const refreshVisible = () => {
      if (!document.hidden && !refreshing) void refresh();
    };

    const timer = setInterval(refreshVisible, 30000);
    document.addEventListener("visibilitychange", refreshVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  });

  function upsert(item: ui.Automation) {
    generation++;
    refreshing = false;
    loaded = true;
    items = [item, ...items.filter((x) => x.id !== item.id)].sort((a, b) => a.name.localeCompare(b.name));
    problem = "";
    editing = undefined;
  }

  async function change(item: ui.Automation, action: "Run" | "Delete" | "toggle") {
    if (busy) return;
    busy = item.id;
    generation++;
    refreshing = false;
    problem = "";
    const { id, revision, graphJson, enabled, name } = item;

    try {
      if (action === "Delete") {
        await deleteAutomation(id, revision);
        items = items.filter((x) => x.id !== id);
      } else if (action === "Run") upsert(await runAutomation(id, revision));
      else upsert(await saveAutomation({ id, revision, name, graphJson, enabled: !enabled }));
    } catch (cause) {
      problem =
        cause instanceof HttpError ? cause.message : "Couldn’t confirm the change. Refresh before trying again.";
    } finally {
      busy = "";
      confirm = undefined;
    }
  }
</script>

{#if editing}
  {#key editing.initial}
    <SvelteFlowProvider>
      <Editor
        initial={editing.initial}
        initialMessage={editing.message}
        item={editing.item}
        history={items.find((i) => i.id === editing?.item?.id)}
        showRuns={!!editing.runs}
        {refresh}
        {refreshing}
        {loadProblem}
        close={() => (editing = undefined)}
        saved={upsert}
      />
    </SvelteFlowProvider>
  {/key}
{:else}
  <div class={["min-h-0 flex-1 overflow-y-auto overscroll-contain", className]}>
    <div class="mx-auto grid max-w-5xl grid-cols-1 gap-10 px-4 py-6 sm:px-8 sm:py-9">
      <section class="grid min-w-0 grid-cols-1 gap-4">
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1">
          <h1 data-guide="automations-list" class="text-base/7 font-semibold">Workflows</h1>
          <div class="flex items-center gap-2">
            <IconButton
              icon="arrow-path"
              label="Refresh workflows"
              spin={refreshing}
              disabled={!!busy || refreshing}
              onclick={refresh}
            />
            <Button
              icon="plus"
              size="sm"
              variant="primary"
              disabled={!!busy}
              onclick={() => (editing = { initial: draft("blank") })}>New workflow</Button
            >
          </div>
          {#if loaded && !items.length && !loadProblem}
            <p class="w-full text-base/6 text-pretty text-muted sm:text-sm/6">
              {#if settings.tipsEnabled}
                Run several steps on a schedule or after an event, like a failed check.
              {/if}
              <a
                class="rounded text-brand-700 underline focus-ring hover:no-underline dark:text-brand-400"
                data-sveltekit-replacestate
                data-sveltekit-reset="false"
                href="/automations?new=task">Schedule a task</a
              >{settings.tipsEnabled ? " to send one message." : ""}
            </p>
          {/if}
        </div>
        {#if problem || loadProblem}<Alert tone="error">{problem || loadProblem}</Alert>{/if}
        {#if !loaded}<p class="text-sm text-muted">Loading workflows…</p>
        {:else if items.length}
          <SettingsGroup>
            <ul role="list" class="divide-y divide-zinc-950/5 dark:divide-white/10">
              {#each items as item (item.id)}
                {@const flow = decodeGraph(item.graphJson)}
                {@const startStep = flow.nodes.map((n) => n.step).find(isTrigger)!}
                <WorkflowRow
                  {item}
                  {startStep}
                  {busy}
                  {now}
                  onedit={(runs) => (editing = { item, runs, initial: { name: item.name, flow } })}
                  onduplicate={() => (editing = { initial: { name: ("Copy of " + item.name).slice(0, 100), flow } })}
                  ontoggle={() => void change(item, "toggle")}
                  onconfirm={(action) => (confirm = { item, action })}
                />
              {/each}
            </ul>
          </SettingsGroup>
        {/if}
        {#if loaded && !loadProblem}
          <Templates
            autoOpen={settings.tipsEnabled && !items.length}
            disabled={!!busy}
            onstart={(id) => (editing = { initial: draft(id) })}
          />
        {/if}
      </section>
      <ScheduledTasks {schedules} secondary bind:creating />
    </div>
  </div>
{/if}

<Dialog
  title={(confirm?.action ?? "Run") + " workflow?"}
  bind:open={
    () => !!confirm,
    (open) => {
      if (!open) confirm = undefined;
    }
  }
  dismissible={!busy}
>
  {#if confirm}
    <p>
      {confirm.action === "Delete"
        ? "This removes the workflow and its history. Existing threads stay in Canopy."
        : "This runs the saved steps now. Check the selected threads before you continue."}
    </p>
    <p class="mt-3 font-medium wrap-anywhere">{confirm.item.name}</p>
  {/if}
  {#snippet footer()}
    {#if confirm}
      <DialogActions>
        <Button disabled={!!busy} onclick={() => (confirm = undefined)}>Cancel</Button>
        <Button
          variant={confirm.action === "Delete" ? "danger" : "primary"}
          loading={!!busy}
          onclick={() => confirm && void change(confirm.item, confirm.action)}>{confirm.action} workflow</Button
        >
      </DialogActions>
    {/if}
  {/snippet}
</Dialog>
