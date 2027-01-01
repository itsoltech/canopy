<script lang="ts">
  import { goto } from "$app/navigation";
  import type { ResearchConfig } from "@canopy/domain/autoresearch";
  import { onMount, tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { queries, revalidateEvery } from "#lib/shared/queries.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { segmentedItem, segmentedTrack } from "#lib/shared/ui/segmented.ts";
  import ResearchBrief from "./ResearchBrief.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import AdvancedOptions from "./AdvancedOptions.svelte";
  import { cloneSetup, missingRun, rejection, runHref, type ResearchApi } from "./api.ts";
  import Experiment from "./Experiment.svelte";
  import FleetOptions from "./FleetOptions.svelte";
  import Planner from "./Planner.svelte";
  import { captureSetup, restoreFields } from "./draft-storage.ts";
  import type { ResearchDraft } from "./drafts.svelte.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import ReviewStart from "./ReviewStart.svelte";
  import RunLimits from "./RunLimits.svelte";
  import { RunSetup } from "./setup.svelte.ts";
  import Templates from "./Templates.svelte";

  let {
    api,
    draft,
    clone,
    trial,
    inputs,
    onmissing,
    class: className,
  }: {
    api: ResearchApi;
    draft: ResearchDraft;
    clone: string | null;
    trial: string | null;
    inputs: string | null;
    onmissing: () => void;
    class?: ClassValue;
  } = $props();

  let cursors = $state.raw(untrack(() => draft.cursors));
  const cachePage = $derived(cursors.length ? api.history(cursors.at(-1)) : api.list);
  const next = $derived(cachePage.data?.next);

  const setup = new RunSetup(
    () => cachePage.data?.runs ?? [],
    untrack(() => api),
  );

  const empty = JSON.stringify(captureSetup(setup));
  const resume = untrack(() => draft.fields);

  if (resume) restoreFields(setup, resume);

  let placement = untrack(() => setup.placement);
  let header = $state<HTMLDivElement>();
  let discard = $state(false);
  let loading = $state(untrack(() => !resume && clone !== null));
  let problem = $state("");
  let busy = $state(false);
  let editing = $state(untrack(() => draft.editing));
  let templates = $state(false);
  let version = $state(0);
  let form = $state<HTMLFieldSetElement>();
  const controller = new AbortController();

  $effect(() => {
    if (setup.shareCache && cursors.length) return revalidateEvery(cachePage.key, 10000);
  });

  let initial = true;

  $effect(() => {
    if (loading || problem) return;
    const values = captureSetup(setup);
    const current = setup.placement;
    const manual = editing;
    const pages = cursors;
    const message = draft.input;

    untrack(() => {
      if (current !== placement) {
        placement = current;
        draft.restart();
      }

      if (initial) {
        initial = false;

        if (clone === null || resume) return;
      }

      if (
        !message.trim() &&
        !manual &&
        !draft.turn &&
        !draft.sending &&
        !draft.error &&
        !values.question.trim() &&
        JSON.stringify({ ...values, question: "" }) === empty
      ) {
        if (draft.fields) draft.clear();

        return;
      }

      draft.update(values, manual, pages);
    });
  });

  $effect(() => {
    if (draft.started) void goto(runHref(draft.started), { replace: true });
  });

  function removeDraft() {
    discard = false;
    draft.remove();
    void goto("/autoresearch?create=1", { replace: true });
  }

  onMount(() => {
    if (!loading) return;
    void loadClone(controller.signal);

    return () => controller.abort();
  });

  async function loadClone(signal: AbortSignal) {
    problem = "";
    loading = true;

    try {
      const source = await cloneSetup(clone ?? "", trial, inputs, signal);

      if (signal.aborted) return;

      if (!source) {
        problem =
          inputs === null
            ? "This setup is unavailable. Choose a run or a completed experiment round."
            : "These files are unavailable. Choose a run with saved inputs or outputs.";

        return;
      }

      restore(source.config, source.revision);
    } catch (cause) {
      if (signal.aborted) return;

      if (cause instanceof Error && missingRun(cause)) {
        api.refreshHistory();
        onmissing();

        return;
      }

      problem =
        (cause instanceof Error && rejection(cause)) || "Could not load the setup. Check the connection and try again.";
    } finally {
      loading = false;
    }
  }

  function restore(config: ResearchConfig, revision = "") {
    setup.permissionOverride = undefined;
    setup.restore(config, revision);
    draft.restart();
    draft.input = "";
    version++;
    editing = true;
    cursors = [];
  }

  async function showSetup() {
    editing = true;
    await tick();
    header?.scrollIntoView({ block: "start" });
    header?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  async function focusIssue() {
    await tick();
    form?.querySelector<HTMLElement>('[aria-invalid="true"]:enabled')?.focus();
  }
</script>

<div class={["@container min-w-0 text-base/6 wrap-anywhere sm:text-sm/6", className]}>
  {#if loading}
    <p role="status" class="text-muted">Loading the setup…</p>
  {:else if problem}
    <Alert tone="error"
      >{problem}
      <div class="flex flex-wrap gap-2 pt-2">
        <Button size="sm" onclick={() => loadClone(controller.signal)}>Retry</Button>
        <ButtonLink size="sm" href="/autoresearch?create=1">Create new run</ButtonLink>
      </div>
    </Alert>
  {:else}
    <fieldset bind:this={form} class="grid min-w-0 grid-cols-1 gap-4" disabled={busy || draft.starting}>
      <div bind:this={header} class="grid min-w-0 scroll-mt-4 grid-cols-1 gap-3">
        <div class="flex items-center justify-between gap-2">
          <h1 class="text-xl/7 font-semibold">
            {setup.branch ? "Branch from a round" : draft.turn ? "Research draft" : "New research"}
          </h1>
          <div class="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              icon="square-2-stack"
              aria-label="Manage templates"
              onclick={() => (templates = true)}><span class="@max-md:hidden">Manage templates</span></Button
            >
            <IconButton
              size="sm"
              icon="trash"
              label="Discard draft"
              disabled={!draft.fields}
              onclick={() => (discard = true)}
            />
          </div>
        </div>
        {#if draft.temporary}
          <Alert tone="warning">Canopy can’t save this draft across reloads. Keep this tab open while you work.</Alert>
        {/if}
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Setup method"
            class={[segmentedTrack, "grid min-w-0 grid-cols-2 @max-md:w-full"]}
          >
            <button
              type="button"
              class={[segmentedItem, "pointer-coarse:min-h-11"]}
              aria-pressed={!editing}
              data-active={!editing || undefined}
              onclick={() => (editing = false)}
            >
              {draft.turn ? "Agent plan" : "Plan with agent"}
            </button>
            <button
              type="button"
              class={[segmentedItem, "pointer-coarse:min-h-11"]}
              aria-pressed={editing}
              data-active={editing || undefined}
              onclick={() => (editing = true)}
            >
              {draft.turn ? "Edit setup" : "Set up manually"}
            </button>
          </div>
          {#if editing && draft.turn?.reply.threadId}
            <TextLink class="text-sm/5" href="/threads/{encodeURIComponent(draft.turn.reply.threadId)}"
              >Open planning thread</TextLink
            >
          {:else if draft.fields && !draft.temporary}
            <p class="text-sm/5 text-muted @max-md:hidden @4xl/split:hidden">Draft saved in this tab</p>
          {/if}
        </div>
      </div>
      {#key version}
        <ResearchBrief {setup} {draft} {editing} />
      {/key}
      {#key setup.placement + version}
        <Planner {api} {setup} {draft} {editing} {showSetup} />
      {/key}
      {#key version}
        {#if editing}
          <div class="grid min-w-0 grid-cols-1 gap-4" in:swap>
            {#if setup.measured}
              <Experiment {setup} />
              {#if setup.shareCache}
                {#if cachePage.snapshot.error}
                  <Alert tone="error"
                    >Couldn’t load earlier runs.
                    <Button size="sm" onclick={() => queries.invalidate(cachePage.key)}>Retry</Button>
                  </Alert>
                {:else if !cachePage.snapshot.loaded}
                  <p role="status" class="text-sm/5 text-muted">Loading saved runs…</p>
                {/if}
                {#if cursors.length || next}
                  <nav
                    aria-label="Starting cache history"
                    class="flex flex-wrap items-center gap-2 text-sm/5 text-muted"
                  >
                    <Button size="sm" disabled={!cursors.length} onclick={() => (cursors = cursors.slice(0, -1))}
                      >Newer runs</Button
                    >
                    <span>Page {(cursors.length + 1).toLocaleString()}</span>
                    <Button
                      size="sm"
                      disabled={!next}
                      onclick={() => {
                        if (next) cursors = [...cursors, next];
                      }}>Older runs</Button
                    >
                  </nav>
                {/if}
              {/if}
              <FleetOptions {setup} />
            {/if}
            {#if !setup.scenario}
              <RunLimits {setup} />
              <AdvancedOptions {setup} />
            {/if}
            <ReviewStart {api} {setup} research={draft} bind:busy {focusIssue} />
          </div>
        {/if}
      {/key}
    </fieldset>
    {#if templates}
      <Templates {api} {setup} use={restore} close={() => (templates = false)} />
    {/if}
  {/if}
</div>

{#if discard}
  <Dialog title="Discard draft?" bind:open={discard}>
    <p class="line-clamp-3 font-medium wrap-anywhere">{draft.title}</p>
    <p class="mt-2">You can’t recover these settings or any unsent message.</p>
    {#if draft.turn || draft.sending}
      <p class="mt-2">Canopy keeps the planning thread and any work in progress.</p>
    {/if}
    {#snippet footer()}
      <DialogActions>
        <Button data-autofocus onclick={() => (discard = false)}>Cancel</Button>
        <Button variant="danger" onclick={removeDraft}>Discard draft</Button>
      </DialogActions>
    {/snippet}
  </Dialog>
{/if}

<style>
  /* Leave room to scroll the form around the software keyboard. Older engines
     without field-sizing still get a taller, independently scrollable editor. */
  @media (pointer: coarse), (width < 40rem) {
    fieldset :global(textarea) {
      min-width: 0;
      min-height: 7rem;
      height: 24dvh;
      max-height: min(34dvh, 16rem);
      overflow-y: auto;
      touch-action: manipulation;
      resize: none;
      font-size: 1rem;

      @supports (field-sizing: content) {
        field-sizing: content;
        height: auto;
      }
    }
  }
</style>
