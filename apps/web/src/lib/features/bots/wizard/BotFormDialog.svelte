<script lang="ts">
  import { tick, untrack } from "svelte";
  import { isString } from "#lib/shared/json.ts";
  import type { ClassValue } from "svelte/elements";
  import type { ModelOption } from "#lib/features/models/catalog.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { defaultAppearance, normalizeColor } from "../mascot.ts";
  import AppearanceFields from "./AppearanceFields.svelte";
  import ProviderModelFields from "./ProviderModelFields.svelte";
  import BotWorkerField from "./BotWorkerField.svelte";
  import { botInstancesOnWorker, defaultBotWorker } from "../live.ts";
  import {
    appearanceError,
    selectionError,
    type BotAppearanceDraft,
    type BotModelDraft,
    type BotProviderInstance,
    type CreateBotDraft,
    type GenerateDraftMascot,
    type MascotGeneration,
  } from "./draft.ts";

  /** Internal shared dialog: public create/edit components keep their callback contracts separate. */
  let {
    open = $bindable(false),
    instances = [],
    existingNames,
    initial,
    oncreate,
    onsave,
    ongeneratemascot,
    allowReferenceImage = false,
    generation,
    loading = false,
    loadError = "",
    onreload,
    class: className,
  }: {
    open?: boolean;
    instances?: readonly BotProviderInstance[];
    existingNames: readonly string[];
    initial?: BotAppearanceDraft;
    oncreate?: (draft: CreateBotDraft) => Promise<void>;
    onsave?: (draft: BotAppearanceDraft) => Promise<void>;
    ongeneratemascot?: GenerateDraftMascot | undefined;
    allowReferenceImage?: boolean;
    generation?: MascotGeneration | undefined;
    loading?: boolean;
    loadError?: string;
    onreload?: () => void;
    class?: ClassValue;
  } = $props();

  const editing = $derived(initial !== undefined);
  let name = $state("");
  let shape = $state("round");
  let color = $state(defaultAppearance.color);
  let instanceId = $state("");
  let chosenWorkerId = $state<string>();
  const workerId = $derived(chosenWorkerId ?? defaultBotWorker(instances));
  const workerInstances = $derived(botInstancesOnWorker(instances, workerId));
  let option = $state.raw<ModelOption>();
  let effort = $state<string>();
  let serviceTier = $state<string>();
  let busy = $state(false);
  let generating = $state(false);
  let submitted = $state(false);
  let customized = $state(false);

  const readyModels = $derived(
    workerInstances.flatMap((i) =>
      workerId
        ? i.readyModelsByWorker
          ? (i.readyModelsByWorker.get(workerId) ?? [])
          : i.models
        : (i.readyAutomaticModels ?? i.models),
    ),
  );

  const models = $derived(workerInstances.flatMap((i) => i.models));
  const defaults = $derived(readyModels.length ? readyModels : models);

  const preferred = $derived(
    customized && models.some((m) => m.key === option?.key)
      ? undefined
      : (defaults.find((m) => m.isDefault) ?? defaults[0]),
  );

  const canChooseWorker = $derived(!!workerId || instances.some((i) => i.models.length));
  const waitingForWorker = $derived(option && !readyModels.some((m) => m.key === option?.key));

  const needsPinnedWorker = $derived(
    !workerId &&
      waitingForWorker &&
      instances.some((i) =>
        [...(i.readyModelsByWorker?.values() ?? [])].some((choices) => choices.some((m) => m.key === option?.key)),
      ),
  );

  const model = $derived(option?.model);

  const shapeGeneration = $derived.by((): MascotGeneration | undefined => {
    if (!open || editing) return open ? generation : undefined;
    const generate = ongeneratemascot;

    if (!generate) return undefined;

    if (loading) return { unavailable: "Loading models…" };

    if (loadError) return { unavailable: "Reload providers and models to generate a shape." };

    if (model === undefined || !instanceId)
      return {
        unavailable: canChooseWorker
          ? "Choose a worker with a model under Advanced options."
          : "Configure a provider to generate a shape.",
      };

    if (needsPinnedWorker) return { unavailable: "Choose a worker under Advanced options." };

    if (waitingForWorker) return { unavailable: "Start a worker with this bot’s model." };
    const draft: BotModelDraft = { providerInstanceId: instanceId, workerId, model, effort };

    return { run: (input, signal) => generate(draft, input, signal), allowReferenceImage };
  });

  let advanced = $state(false);
  let error = $state<string>();
  let form = $state<HTMLFormElement>();
  let session = $state(0);
  let wasOpen = false;

  $effect(() => {
    if (open && !wasOpen)
      untrack(() => {
        name = initial?.name ?? "";
        shape = initial?.shape ?? defaultAppearance.shape;
        color = initial?.color ?? defaultAppearance.color;
        instanceId = "";
        chosenWorkerId = undefined;
        option = undefined;
        effort = undefined;
        serviceTier = undefined;
        error = undefined;
        submitted = false;
        advanced = false;
        customized = false;
        session += 1;
        // The keyed fields mount after the draft has been reset.
        void tick().then(() => {
          if (open) form?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
        });
      });
    wasOpen = open;
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if (busy || generating || (!editing && (loading || loadError || needsPinnedWorker))) return;
    submitted = true;
    error = undefined;

    if (appearanceError({ name, color }, existingNames, initial?.name)) {
      await tick();
      form?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();

      return;
    }

    if (!editing) error = selectionError(workerInstances, instanceId, option, effort, serviceTier);

    if (error) return;
    const appearance: BotAppearanceDraft = { name: name.trim().normalize("NFC"), shape, color: normalizeColor(color)! };
    busy = true;

    try {
      if (editing && onsave) await onsave(appearance);
      else if (oncreate && option)
        await oncreate({
          ...appearance,
          providerInstanceId: instanceId,
          workerId,
          model: option.model,
          effort,
          serviceTier,
        });
      else throw new Error("No save handler is configured.");
      open = false;
    } catch (cause) {
      error =
        (cause instanceof Error ? cause.message : isString(cause) ? cause : "") ||
        "Could not save your bot. Try again.";
    } finally {
      busy = false;
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.isComposing || event.defaultPrevented) return;
    const target = event.target;

    if (!(target instanceof Element) || target.closest("[popover]")) return;

    if (event.key === "Enter" && target.matches("input, [role=radio]")) {
      event.preventDefault();
      form?.requestSubmit();
    }
  }
</script>

<Dialog
  bind:open
  title={editing ? "Edit bot appearance" : "Create bot"}
  bare
  dismissible={!busy}
  class={className}
  onkeydown={keydown}
>
  <form bind:this={form} novalidate onsubmit={submit} aria-busy={busy || undefined}>
    <div class="flex items-start justify-between gap-4 px-5 pt-6 pb-4 sm:px-6">
      <p aria-hidden="true" class="text-xl font-semibold text-balance">
        {editing ? "Edit bot appearance" : "Create bot"}
      </p>
      <IconButton icon="x-mark" label="Close" size="sm" disabled={busy} onclick={() => (open = false)} />
    </div>
    <div class="grid gap-5 px-5 pb-5 sm:px-6">
      {#key session}
        <AppearanceFields
          bind:name
          bind:shape
          bind:color
          {existingNames}
          originalName={initial?.name}
          {submitted}
          creating={!editing}
          disabled={busy}
          generation={shapeGeneration}
          bind:generating
        />
        {#if !editing}
          {#if loading}
            <p role="status" class="text-sm/6 text-muted">Loading providers and models…</p>
          {:else if loadError}
            <Alert tone="error">{loadError}</Alert>
            {#if onreload}<Button onclick={onreload}>Try again</Button>{/if}
          {:else}
            <ProviderModelFields
              instances={workerInstances}
              bind:instanceId
              bind:option
              bind:effort
              bind:serviceTier
              {preferred}
              onchange={() => {
                chosenWorkerId = workerId;
                customized = true;
              }}
              disabled={busy}
            >
              {#snippet layout(controls)}
                {#if !option}
                  <Alert title="No models available">
                    {#if canChooseWorker}Choose another worker under Advanced options or{/if}
                    <a href="/settings/providers" class="rounded-md underline focus-ring"
                      >{canChooseWorker ? "configure a provider" : "Configure a provider"}</a
                    >.
                  </Alert>
                {:else if needsPinnedWorker}
                  <Alert title="Choose a worker"
                    >This model is available on specific workers. Choose one under Advanced options.</Alert
                  >
                {:else if waitingForWorker}
                  <Alert title="Waiting for a worker"
                    >You can create your bot now. Start a worker with this provider to get replies.</Alert
                  >
                {/if}
                <Disclosure bind:open={advanced} align="center" summaryClass="min-h-11">
                  {#snippet summary()}
                    <span class="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span class="text-base/6 font-medium sm:text-sm/6">Advanced options</span>
                      {#if option}<span class="min-w-0 truncate text-sm/6 text-muted">{option.name}</span>{/if}
                    </span>
                  {/snippet}
                  <div class="grid gap-4 pt-3">
                    <BotWorkerField
                      bind:value={() => workerId, (value) => (chosenWorkerId = value)}
                      {instanceId}
                      disabled={busy}
                    />
                    {#if option}{@render controls()}{/if}
                  </div>
                </Disclosure>
              {/snippet}
            </ProviderModelFields>
          {/if}
        {/if}
      {/key}
      {#if error}<Alert tone="error">{error}</Alert>{/if}
    </div>
    <div
      class="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-zinc-950/10 bg-surface px-5 pt-3 pb-[max(--spacing(4),env(safe-area-inset-bottom))] sm:px-6 dark:border-white/10"
    >
      {#if busy}<p
          class="mr-auto min-w-0 basis-full text-base/6 text-zinc-500 sm:text-sm/5 dark:text-zinc-400"
          role="status"
        >
          {editing ? "Saving appearance…" : "Creating your bot…"}
        </p>{/if}
      {#if editing}<Button disabled={busy} onclick={() => (open = false)}>Cancel</Button>{/if}
      <Button
        type="submit"
        variant="primary"
        class={editing ? undefined : "w-full"}
        loading={busy}
        disabled={generating || (!editing && (loading || !!loadError || !option || !name.trim() || needsPinnedWorker))}
        >{editing ? "Save changes" : "Create bot"}</Button
      >
    </div>
  </form>
</Dialog>
