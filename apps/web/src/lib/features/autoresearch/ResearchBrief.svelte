<script lang="ts">
  import { tick, untrack } from "svelte";
  import { documentTarget, researchTextLimit } from "@canopy/domain/autoresearch";
  import { itemTargetLabel } from "@canopy/ui/autoresearch-plans";
  import Button from "#lib/shared/ui/Button.svelte";
  import { clipped } from "#lib/shared/ui/clipped.ts";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { score } from "@canopy/ui/autoresearch";
  import RunLimits from "./RunLimits.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import ItemTarget from "./ItemTarget.svelte";
  import MethodChoice from "./MethodChoice.svelte";
  import Placement from "./Placement.svelte";
  import RunReference from "./RunReference.svelte";
  import type { RunSetup } from "./setup.svelte.ts";
  import type { ResearchDraft } from "./drafts.svelte.ts";

  let { setup, draft, editing }: { setup: RunSetup; draft: ResearchDraft; editing: boolean } = $props();

  const id = $props.id();
  let expanded = $state(untrack(() => !!setup.questionIssue || setup.invalidLimits));
  let shortened = $state(false);
  let fullQuestion = $state(false);
  let summary = $state<HTMLDivElement>();
  const questionError = $derived(setup.errors.question);

  const planning = $derived(
    !editing && !!(draft.sending || draft.turn) && setup.ready && !setup.questionIssue && !setup.invalidLimits,
  );

  const target = $derived(documentTarget({ mode: setup.mode, instructions: setup.advanced.instructions }));

  const description = $derived(
    [
      setup.mode === "sources" ? "Web sources" : setup.scenario ? "Scenario file" : "Experiment",
      setup.project?.name,
      setup.worker?.name,
    ]
      .filter(Boolean)
      .join(" · "),
  );

  const limits = $derived(
    setup.invalidLimits
      ? "Check limits"
      : [
          setup.unlimited
            ? "No round limit"
            : setup.rounds === 1
              ? "1 round"
              : setup.rounds.toLocaleString() + " rounds",
          setup.maxMinutes && score(setup.maxMinutes) + " min",
          setup.budgetUsd ? score(setup.budgetUsd) + " USD" : "No budget limit",
        ]
          .filter(Boolean)
          .join(" · "),
  );

  const prompts = {
    sources: "For example, write a guide to vocal mixing with sources and listening tests.",
    measure: "Which index reduces search latency without lowering recall?",
    scenario: "What do you want to test with this scenario?",
  };

  async function toggleQuestion() {
    fullQuestion = !fullQuestion;
    await tick();
    summary?.scrollIntoView({ block: "nearest" });
  }
</script>

{#snippet counter(value: string)}
  <span class="text-xs/5 text-muted tabular-nums">
    {value.length.toLocaleString()} / {researchTextLimit.toLocaleString()}
  </span>
{/snippet}

{#if planning && !expanded}
  <div bind:this={summary} class="grid min-w-0 scroll-mt-3 grid-cols-1 gap-1">
    <div class="flow-root min-w-0">
      <Button class="float-right ml-3" size="sm" icon="pencil-square" onclick={() => (expanded = true)}
        >Edit brief</Button
      >
      <p
        {id}
        class={["font-medium whitespace-pre-wrap select-text", !fullQuestion && "line-clamp-2"]}
        {@attach clipped(({ clipped }) => (shortened = !!clipped))}
      >
        {setup.question.trim() || draft.title}
      </p>
    </div>
    <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm/5 text-muted">
      {#if shortened || fullQuestion}
        <Button size="sm" variant="text" aria-controls={id} aria-expanded={fullQuestion} onclick={toggleQuestion}>
          {fullQuestion ? "Show less" : "Show full question"}
        </Button>
      {/if}
      {#if target}<span class="tabular-nums">{itemTargetLabel(target)}</span>{/if}
      <span class="line-clamp-2">{description}</span>
    </div>
  </div>
{:else}
  <div class="grid min-w-0 grid-cols-1 gap-1.5">
    <div class="flex items-center justify-between gap-2">
      <label class="font-medium" for={id}>Research question</label>
      {@render counter(setup.question)}
    </div>
    <div
      class={[
        "grid min-w-0 grid-cols-1 gap-1 rounded-xl bg-surface outline-1 -outline-offset-1 has-[textarea:focus]:outline-2",
        questionError ? "outline-rose-500" : "outline-divider has-[textarea:focus]:outline-accent",
      ]}
    >
      <textarea
        {id}
        name="question"
        class="block field-sizing-content max-h-72 min-h-24 w-full resize-none overflow-y-auto bg-transparent px-3 pt-3 pb-2 text-base/6 placeholder:text-muted focus:outline-none"
        rows={4}
        aria-invalid={questionError ? true : undefined}
        aria-describedby={questionError ? id + "-error" : undefined}
        placeholder={prompts[setup.mode]}
        bind:value={setup.question}></textarea>
      {#if !setup.branch}
        <div class="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 px-2 pb-2 @xs:gap-x-3 pointer-coarse:gap-y-3">
          <MethodChoice value={setup.mode} choose={(mode) => setup.chooseMethod(mode)} />
          {#if setup.mode === "sources"}
            <ItemTarget bind:instructions={setup.advanced.instructions} />
          {/if}
        </div>
      {/if}
    </div>
    <FieldError message={questionError} id={id + "-error"} />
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
  {/if}
  {#if editing && !setup.scenario}
    <div class="grid grid-cols-1 gap-1">
      <Field label="Research instructions" optional error={setup.errors.instructions}>
        <Textarea
          name="instructions"
          rows={4}
          class="field-sizing-content max-h-80 min-h-24"
          placeholder="Describe the format, sources and checks you want in the finished work."
          bind:value={setup.advanced.instructions}
        />
      </Field>
      <div class="flex justify-end">{@render counter(setup.advanced.instructions)}</div>
    </div>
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
  {#if !editing && !setup.scenario}
    <Disclosure summaryClass="font-medium pointer-coarse:min-h-12" align="center">
      {#snippet summary()}
        <span class="flex flex-wrap items-baseline gap-x-3">
          <span>Run limits</span>
          <span class="text-sm/5 font-normal text-muted tabular-nums">{limits}</span>
        </span>
      {/snippet}
      <RunLimits {setup} preview />
    </Disclosure>
  {/if}
  {#if planning}
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm/5 text-muted">Changing the project, worker or model starts a new plan.</p>
      <Button size="sm" onclick={() => (expanded = false)}>Hide brief</Button>
    </div>
  {/if}
{/if}
