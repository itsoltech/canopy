<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { userAdvisorForProject } from "@canopy/domain/new-thread-choices";
  import { advisorCopy } from "@canopy/ui/advisor";
  import AdvisorPicker from "#lib/features/models/AdvisorPicker.svelte";
  import { advisorOn, mergedAdvisorOptions } from "#lib/features/models/advisor.ts";
  import { modelOptions } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import AdvisorScopeRow from "./AdvisorScopeRow.svelte";
  import PreferenceRow from "./PreferenceRow.svelte";

  /**
   * The advisor rows of the thread defaults (their own "Advisor" group in Settings → Threads and a project's
   * settings): its model, automatic review and, for your defaults only, the projects it applies to. With `inherited`
   * (your defaults, seen from a project) the model can stay "Use my default", as your advisor applies to `placement`.
   */
  let {
    value,
    inherited,
    placement,
    onchange,
  }: {
    value: ui.ThreadDefaults;
    inherited?: ui.ThreadDefaults | undefined;
    placement?: { id: string; kind: string } | undefined;
    onchange: (next: ui.ThreadDefaults) => void;
  } = $props();

  const overview = useOverview();
  const models = useModelCatalog();

  // Advisors any worker offers (the thread's worker decides when it starts).
  const choices = $derived(
    mergedAdvisorOptions(
      overview.ownWorkers.map((worker) =>
        modelOptions({ worker, catalog: models.of(worker.id), threads: overview.threads.values() }),
      ),
    ),
  );

  const set = (change: Partial<Omit<ui.ThreadDefaults, "$typeName">>) =>
    onchange(create(ui.ThreadDefaultsSchema, { ...value, ...change }));
</script>

<PreferenceRow
  title={advisorCopy.modelTitle}
  resetLabel="Reset advisor model to default"
  changed={inherited ? value.advisor !== undefined : advisorOn(value.advisor)}
  onreset={() => set({ advisor: undefined })}
>
  {#snippet control()}
    <div class="w-56 sm:w-48">
      <AdvisorPicker
        label={advisorCopy.modelLabel}
        options={choices}
        value={value.advisor}
        inherited={inherited && userAdvisorForProject(inherited, placement)}
        inheritLabel={inherited ? advisorCopy.inherit : undefined}
        onchange={(advisor) => set({ advisor })}
      />
    </div>
  {/snippet}
</PreferenceRow>
{#if advisorOn(value.advisor)}
  {@const advisor = value.advisor}
  <PreferenceRow
    title={advisorCopy.reviewTitle}
    resetLabel="Reset automatic review to off"
    description={advisorCopy.reviewHint}
    changed={advisor.automaticReview}
    onreset={() => set({ advisor: { ...advisor, automaticReview: false } })}
  >
    {#snippet control()}
      <Switch
        name="advisorAutomaticReview"
        label={advisorCopy.review}
        checked={advisor.automaticReview}
        onchange={(automaticReview) => set({ advisor: { ...advisor, automaticReview } })}
      />
    {/snippet}
  </PreferenceRow>
  {#if !inherited}
    <AdvisorScopeRow value={value.advisorProjects} onchange={(advisorProjects) => set({ advisorProjects })} />
  {/if}
{/if}
