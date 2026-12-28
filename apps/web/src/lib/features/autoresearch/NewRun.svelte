<script lang="ts">
  import type { ResearchConfig } from "@canopy/domain/autoresearch";
  import { onMount, tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { queries, revalidateEvery } from "#lib/shared/queries.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import AdvancedOptions from "./AdvancedOptions.svelte";
  import { cloneSetup, missingRun, rejection, type ResearchApi } from "./api.ts";
  import Experiment from "./Experiment.svelte";
  import FleetOptions from "./FleetOptions.svelte";
  import MethodChoice from "./MethodChoice.svelte";
  import Placement from "./Placement.svelte";
  import Planner from "./Planner.svelte";
  import { takePlan } from "./planning.ts";
  import ReviewStart from "./ReviewStart.svelte";
  import RunLimits from "./RunLimits.svelte";
  import RunReference from "./RunReference.svelte";
  import { RunSetup } from "./setup.svelte.ts";
  import Templates from "./Templates.svelte";

  let {
    api,
    clone,
    trial,
    inputs,
    onmissing,
    class: className,
  }: {
    api: ResearchApi;
    clone: string | null;
    trial: string | null;
    inputs: string | null;
    onmissing: () => void;
    class?: ClassValue;
  } = $props();

  let cursors = $state.raw<string[]>([]);
  const cachePage = $derived(cursors.length ? api.history(cursors.at(-1)) : api.list);
  const next = $derived(cachePage.data?.next);

  const setup = new RunSetup(
    () => cachePage.data?.runs ?? [],
    untrack(() => api),
  );

  const resume = untrack(() => takePlan(api.list.key, clone, trial, inputs));

  if (resume) untrack(() => setup.restore(resume.config, resume.revision));

  const resumedPlacement = untrack(() => setup.placement);
  let input = $state(resume?.input ?? "");
  let loading = $state(untrack(() => !resume && clone !== null));
  let problem = $state("");
  let busy = $state(false);
  let editing = $state(false);
  let templates = $state(false);
  let version = $state(0);
  let form = $state<HTMLFieldSetElement>();
  const controller = new AbortController();

  $effect(() => {
    if (setup.shareCache && cursors.length) return revalidateEvery(cachePage.key, 10000);
  });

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
    input = "";
    version++;
    editing = true;
    cursors = [];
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
    <fieldset bind:this={form} class="grid min-w-0 grid-cols-1 gap-4" disabled={busy}>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="text-xl/7 font-semibold">{setup.branch ? "Branch from a round" : "New run"}</h1>
        <Button size="sm" icon="square-2-stack" onclick={() => (templates = true)}>Manage templates</Button>
      </div>
      {#if setup.branch && setup.original}
        <div class="grid grid-cols-1 gap-1">
          <p>
            Starting point · <RunReference
              source={setup.original}
              label={setup.branch.index ? `Round ${setup.branch.index.toLocaleString()}` : "Original baseline"}
            />
          </p>
          {#if setup.original.available !== false}
            <p class="text-sm/5 text-muted">
              Canopy uses the original evaluator and commit{setup.branch.revision
                ? " " + setup.branch.revision.slice(0, 12)
                : ""}. This run starts without a cache.
            </p>
          {/if}
          <div><Button size="sm" onclick={() => (setup.branch = undefined)}>Use default baseline</Button></div>
        </div>
      {:else}
        <MethodChoice value={setup.mode} choose={(mode) => setup.chooseMethod(mode)} />
      {/if}
      <Placement {setup} />
      {#if setup.scenario}
        <Field
          label="Scenario file"
          description="Enter the path from the workspace root."
          error={setup.errors.scenarioPath}
        >
          <Input
            name="scenarioPath"
            placeholder="experiments/scenario.json"
            maxlength={256}
            spellcheck={false}
            bind:value={setup.scenarioPath}
          />
        </Field>
      {/if}
      {#key setup.placement + version}
        <Planner
          {api}
          {setup}
          bind:editing
          bind:input
          resume={version === 0 && setup.placement === resumedPlacement ? resume : undefined}
        />
      {/key}
      {#key version}
        {#if editing}
          <div class="grid min-w-0 grid-cols-1 gap-4" in:swap>
            <Field label="Research question" error={setup.errors.question}>
              <Textarea
                name="question"
                rows={3}
                maxlength={4000}
                placeholder={setup.mode === "sources"
                  ? "How does a shorter workweek affect staff retention?"
                  : "Which index reduces query time without changing the results?"}
                bind:value={setup.question}
              />
            </Field>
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
            <ReviewStart {api} {setup} bind:busy {focusIssue} />
          </div>
        {/if}
      {/key}
    </fieldset>
    {#if templates}
      <Templates {api} {setup} use={restore} close={() => (templates = false)} />
    {/if}
  {/if}
</div>
