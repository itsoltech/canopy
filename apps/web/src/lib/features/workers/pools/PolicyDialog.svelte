<script lang="ts">
  import { dockerHostLabel, automationProblem, automationForSave, policyErrors } from "@canopy/domain/pool-editor";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { clone } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { configurationError } from "./configuration.ts";
  import AutomationFields from "./AutomationFields.svelte";
  import AutomationSummary from "./AutomationSummary.svelte";
  import PolicyFields from "./PolicyFields.svelte";
  import PoolError from "./PoolError.svelte";
  import PoolSaveWarning from "./PoolSaveWarning.svelte";
  import DockerHostSummary from "./DockerHostSummary.svelte";
  import BoatPreparation from "./BoatPreparation.svelte";
  import { automaticBoat, savePolicy } from "./pools.ts";

  let {
    pool,
    snapshot,
    policy,
    onsaved,
    onexited,
    class: className,
  }: {
    pool: ui.WorkerPool;
    snapshot: ui.WorkerPoolsSnapshot;
    policy: ui.WorkerPoolPolicy;
    onsaved: (snapshot: ui.WorkerPoolsSnapshot) => void;
    onexited: () => void;
    class?: ClassValue;
  } = $props();

  const warningId = $props.id();
  let open = $state(true);
  let draft = $state(untrack(() => clone(ui.WorkerPoolPolicySchema, policy)));
  let section = $state("limits");
  const supported = untrack(() => snapshot.automationSupported);
  let saving = $state(false);
  let error = $state("");

  const problem = $derived.by(() => {
    if (
      supported !== snapshot.automationSupported ||
      !snapshot.pools.some((item) => item.id === pool.id && item.revision === pool.revision)
    )
      return "This pool changed. Close this window and reopen the policy.";

    if (Object.values(policyErrors(draft)).some(Boolean)) return "Check the pool limits.";

    const issue = automationProblem(draft.automation, pool);

    return section !== "automation" && issue ? "Check the automation settings." : issue;
  });

  async function save() {
    if (problem || saving) return;
    saving = true;
    error = "";

    try {
      onsaved(await savePolicy({ ...draft, automation: automationForSave(draft.automation, pool.allowAutomation) }));
      open = false;
    } catch (cause) {
      error = configurationError(cause, "Could not save the policy. Check the pool settings and try again.");
    } finally {
      saving = false;
    }
  }
</script>

<Dialog
  bind:open
  title="Edit pool policy"
  description={pool.name}
  fullscreen
  size="lg"
  dismissible={!saving}
  {onexited}
  class={["scroll-pt-16 scroll-pb-36", className]}
  stickyHeader
>
  <!-- Keep the nested SSH dialog independent. Enter in a repository field must never save the pool policy. -->
  <fieldset disabled={saving} class="grid min-w-0 gap-4">
    <DockerHostSummary label={dockerHostLabel(pool, snapshot.dockerWorkers)} />
    {#if pool.connectionIncomplete}
      <p class="text-sm/5 text-muted">Choose “Edit pool” to finish the worker connection before enabling this pool.</p>
    {:else}
      <div class="flex items-center justify-between gap-3 text-base/6 font-medium sm:text-sm/6">
        Enable pool
        <Switch name="enabled" label="Enable pool" bind:checked={draft.enabled} />
      </div>
    {/if}
    {#if supported && pool.allowAutomation}
      <SegmentedChoice
        label="Pool policy"
        options={[
          { value: "limits", label: "Limits" },
          { value: "automation", label: "Automation" },
        ]}
        bind:value={section}
      />
    {/if}
    {#if section === "automation"}
      <div in:swap>
        <AutomationFields
          {pool}
          bind:policy={draft}
          bots={snapshot.automationBots}
          allProjects={!pool.projectIds.length}
        />
      </div>
    {:else}
      <div in:swap class="grid min-w-0 grid-cols-1 gap-4">
        <PolicyFields bind:draft hourlyUsd={pool.hourlyUsd} />
        {#if automaticBoat(pool)}
          <div class="grid gap-1 text-sm/5 text-muted">
            <p>Policy changes keep the prepared Boat machine.</p>
            {#if draft.minReady > 0}<BoatPreparation />{/if}
          </div>
        {/if}
        {#if pool.allowAutomation}
          <AutomationSummary
            hourlyUsd={pool.hourlyUsd}
            class="border-t border-divider pt-3 text-sm/5 text-muted"
            automation={automationForSave(draft.automation, true)}
            bots={snapshot.automationBots}
          />
        {:else if supported}
          <p class="text-sm/5 text-muted">
            {pool.managed
              ? "Choose “Edit pool” to allow bot or agent requests."
              : "The operator template blocks bot and agent requests."}
          </p>
        {/if}
      </div>
    {/if}
  </fieldset>
  {#snippet footer()}
    {#if error}<PoolError title={error} detail="" class="mb-2" />{/if}
    {#if problem}
      <FieldError message={problem} class="mb-2" />
    {/if}
    {#if draft.enabled}
      <PoolSaveWarning id={warningId} standby={draft.minReady > 0} class="mb-2" />
    {/if}
    <div class="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
      <Button disabled={saving} onclick={() => (open = false)}>Cancel</Button>
      <Button
        onclick={() => void save()}
        aria-describedby={draft.enabled ? warningId : undefined}
        variant="primary"
        loading={saving}
        disabled={!!problem}>Save policy</Button
      >
    </div>
  {/snippet}
</Dialog>
