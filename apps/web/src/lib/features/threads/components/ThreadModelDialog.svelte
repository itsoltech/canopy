<script lang="ts">
  import { advisorCopy } from "@canopy/ui/advisor";
  import type { ui } from "@canopy/contracts";
  import { untrack } from "svelte";
  import type { AdvisorConfig } from "@canopy/contracts";
  import { advisorOn, sameAdvisor } from "#lib/features/models/advisor.ts";
  import AdvisorPicker from "#lib/features/models/AdvisorPicker.svelte";
  import AdvisorReview from "#lib/features/models/AdvisorReview.svelte";
  import { modelOptions, providerName, type ModelOption } from "#lib/features/models/catalog.ts";
  import { useModelCatalog, useThreadModels } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Field from "#lib/shared/ui/Field.svelte";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { updateThread } from "../api.ts";

  /**
   * The thread's default model and reasoning effort (UpdateThread): what turns run with when the
   * composer sends no choice of its own. This dialog edits the active profile, so only its models
   * are offered. The advisor can use any eligible model on the thread's worker. Saving sends only what changed;
   * the new defaults arrive through the thread's stream.
   */
  let {
    open = $bindable(false),
    thread,
    worker,
  }: { open?: boolean; thread: ui.Thread; worker: ui.Worker | undefined } = $props();

  const offer = useThreadModels(() => ({ thread, worker }));
  const catalog = useModelCatalog();
  const overview = useOverview();

  const advisorChoices = $derived(
    modelOptions({ worker, catalog: catalog.of(thread.workerId), threads: overview.threads.values() }),
  );

  // Edits start from the thread's defaults each time the dialog opens.
  let edit = $state<{
    option?: ModelOption | undefined;
    effort?: string | undefined;
    serviceTier?: string | undefined;
    advisor?: AdvisorConfig | undefined;
  }>({});

  $effect.pre(() => {
    if (open)
      edit = {
        option: undefined,
        effort: untrack(() => thread.effort) || undefined,
        serviceTier: untrack(() => thread.serviceTier),
        advisor: untrack(() => thread.advisor),
      };
  });

  const option = $derived(edit.option ?? offer.current);
  let busy = $state(false);
  let error = $state<string>();

  async function save(event: SubmitEvent) {
    event.preventDefault();

    const change = {
      ...(option && offer.current && option.key !== offer.current.key && { model: option.model }),
      ...((edit.effort ?? "") !== thread.effort && { effort: edit.effort ?? "" }),
      ...((edit.serviceTier ?? "") !== thread.serviceTier && { serviceTier: edit.serviceTier ?? "" }),
      ...(!sameAdvisor(edit.advisor, thread.advisor) && { advisor: edit.advisor }),
    };

    if (Object.keys(change).length === 0) return void (open = false);
    busy = true;
    error = undefined;

    try {
      await updateThread(thread.id, change);
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title="Model settings"
  description="Changes apply to future turns in this thread."
>
  <form class="grid gap-4" onsubmit={save}>
    <div class="grid gap-2">
      <p class="text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">Main model</p>
      <div
        class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl p-1.5 pl-3 ring-1 ring-zinc-950/10 dark:ring-white/10"
      >
        {#if option}
          <span class="flex min-w-0 items-center gap-2 text-base/6 text-zinc-500 sm:text-sm/5 dark:text-zinc-400">
            <ProviderIcon provider={option.provider} agentId={option.agentId} />
            <span class="truncate">{providerName(option.provider)} · {option.profileName}</span>
          </span>
          <ModelControls
            options={offer.options}
            bind:option={() => option, (next) => (edit = { ...edit, option: next })}
            bind:effort={() => edit.effort, (next) => (edit = { ...edit, effort: next })}
            bind:serviceTier={() => edit.serviceTier, (next) => (edit = { ...edit, serviceTier: next })}
            showSpeed
            workerId={thread.workerId}
            class="ml-auto"
          />
        {:else}
          <p class="text-base/6 text-zinc-500 sm:text-sm/5 dark:text-zinc-400">
            This thread's agent has no model choice.
          </p>
        {/if}
      </div>
    </div>
    <Field label={advisorCopy.label} description={advisorCopy.hint}>
      <AdvisorPicker
        options={advisorChoices}
        value={edit.advisor}
        workerId={thread.workerId}
        {worker}
        onchange={(advisor) => (edit = { ...edit, advisor })}
      />
    </Field>
    {#if advisorOn(edit.advisor)}
      {@const advisor = edit.advisor}
      <AdvisorReview
        checked={advisor.automaticReview}
        onchange={(automaticReview) => (edit = { ...edit, advisor: { ...advisor, automaticReview } })}
      />
    {/if}
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions>
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button type="submit" variant="primary" loading={busy}>Save</Button>
    </DialogActions>
  </form>
</Dialog>
