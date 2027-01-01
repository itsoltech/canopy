<script lang="ts">
  import { baselineLabel } from "./baseline.ts";
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import { canBranch, cloneHref } from "./api.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import RelatedTrials from "./RelatedTrials.svelte";
  import TrialDetails from "./TrialDetails.svelte";
  import TrialPin from "./TrialPin.svelte";
  import TrialEvidence from "./TrialEvidence.svelte";
  import type { ResearchIndex } from "@canopy/ui/autoresearch-explorer";
  import { swap } from "#lib/shared/ui/motion.ts";
  import { originName, outcome } from "@canopy/ui/autoresearch";
  import TrialResults from "./TrialResults.svelte";
  import SavedFiles from "./SavedFiles.svelte";
  import type { RunFiles } from "./saved-files.ts";

  let {
    run,
    index,
    saved,
    busy,
    pin,
    compare,
    focus,
    current,
    choose,
    class: className,
  }: {
    run: ResearchRun;
    index: ResearchIndex;
    saved: RunFiles;
    busy: number | undefined;
    pin: (trial: ResearchTrial) => void;
    compare: (trial: ResearchTrial) => void;
    focus: (id: number) => void;
    current: ResearchTrial;
    choose: (index: number) => void;
    class?: ClassValue;
  } = $props();

  const trials = $derived(index.trials);
  const measured = $derived(run.config.mode === "measure");
  const status = $derived(outcome(run, current));
  const position = $derived(trials.findIndex((item) => item.index === current.index));
  const parent = $derived(index.parent(current.index));
  const ancestors = $derived(index.path(current.index).slice(0, -1));
  const children = $derived(index.children(current.index));
  const title = $derived(originName(run, current.index));
</script>

<aside aria-label="Round details" class={["@container grid min-w-0 grid-cols-1 content-start bg-surface", className]}>
  <div
    class="sticky top-11 z-10 flex flex-wrap items-center justify-between gap-1 border-b border-divider bg-surface px-4 py-2 @3xl/run:top-0"
  >
    <div aria-live="polite" class="flex flex-wrap items-center gap-2">
      <h2 class="font-semibold">{title}</h2>
      {#if title !== status.label && (current.index || measured)}<Badge tone={status.tone}>{status.label}</Badge>{/if}
    </div>
    <div class="flex items-center gap-0.5">
      {#if measured || current.index}
        <TrialPin trial={current} {pin} {busy} />
      {/if}
      <IconButton
        size="sm"
        label="Previous round"
        icon="chevron-left"
        disabled={!position}
        onclick={() => choose(trials[position - 1]!.index)}
      />
      <IconButton
        size="sm"
        label="Next round"
        icon="chevron-right"
        disabled={position === trials.length - 1}
        onclick={() => choose(trials[position + 1]!.index)}
      />
    </div>
  </div>
  {#key current.index}
    <div class="grid min-w-0 grid-cols-1 gap-4 p-4 select-text" in:swap>
      <section class="grid min-w-0 grid-cols-1 gap-1.5">
        {#if ancestors.length}
          <RelatedTrials {run} trials={ancestors} pathTo={current.index} {choose} />
        {:else if current.index}
          <p class="text-sm/5 text-muted">The starting point wasn’t recorded.</p>
        {/if}
        {#if current.index}
          <h3 class="flex items-center gap-1.5 text-sm/5 font-medium text-muted">
            <Icon name="light-bulb" size="sm" />Hypothesis
          </h3>
        {/if}
        <p class="text-base/6 font-semibold text-pretty whitespace-pre-line">
          {!current.index && measured ? baselineLabel(run) : current.hypothesis}
        </p>
        {#if current.strategy}<p class="text-sm/5 text-muted">Strategy · {current.strategy}</p>{/if}
        {#if children.length}
          <RelatedTrials {run} trials={children} {choose} />
        {/if}
        <div class="flex flex-wrap gap-2 pt-1">
          {#if run.trials.length > 1 && (measured || current.index)}
            <Button icon="arrows-right-left" size="sm" onclick={() => compare(current)}>Compare rounds</Button>
          {/if}
          {#if parent || children.length}
            <Button icon="git-branch" size="sm" onclick={() => focus(current.index)}>Show branch</Button>
          {/if}
          {#if canBranch(run) && current.decision !== "pending"}
            <ButtonLink size="sm" icon="git-fork" href={cloneHref(run.id, current.index)}>Branch from here</ButtonLink>
          {/if}
        </div>
      </section>
      {#if measured || current.index}
        <TrialDetails
          id={run.id}
          trial={current}
          reference={measured ? parent : undefined}
          implementing={run.implementing}
        >
          {#snippet children(detail, reference)}
            {#if detail.prediction || detail.falsification}
              <dl class="grid grid-cols-1 gap-2 border-l-2 border-accent/50 pl-3 text-sm/5">
                {#if detail.prediction}
                  <div>
                    <dt class="font-medium">Prediction</dt>
                    <dd class="whitespace-pre-line text-muted">{detail.prediction}</dd>
                  </div>
                {/if}
                {#if detail.falsification}
                  <div>
                    <dt class="font-medium">What would disprove it</dt>
                    <dd class="whitespace-pre-line text-muted">{detail.falsification}</dd>
                  </div>
                {/if}
              </dl>
            {/if}
            {#if measured && !(run.implementing && current.decision === "pending")}
              <TrialResults {run} trial={detail} parent={reference} />
            {/if}
            {#if detail.artifacts?.length && detail.decision !== "pending" && !detail.pruned}
              <SavedFiles {saved} files={detail.artifacts} index={detail.index} />
            {/if}
            <TrialEvidence trial={detail} {measured} />
          {/snippet}
        </TrialDetails>
      {/if}
    </div>
  {/key}
</aside>
