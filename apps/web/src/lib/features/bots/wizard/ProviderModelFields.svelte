<script lang="ts">
  import type { Snippet } from "svelte";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import { instanceKeyOf, type ModelOption } from "#lib/features/models/catalog.ts";
  import { supportedServiceTier } from "#lib/features/models/service-tier.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import type { BotProviderInstance } from "./draft.ts";

  let {
    instances,
    instanceId = $bindable(""),
    option = $bindable<ModelOption | undefined>(undefined),
    effort = $bindable<string | undefined>(undefined),
    serviceTier = $bindable<string | undefined>(undefined),
    layout,
    preferred,
    showHeading = true,
    disabled = false,
    onchange,
  }: {
    instances: readonly BotProviderInstance[];
    instanceId?: string;
    option?: ModelOption | undefined;
    effort?: string | undefined;
    serviceTier?: string | undefined;
    layout?: Snippet<[Snippet]>;
    preferred?: ModelOption | undefined;
    showHeading?: boolean;
    disabled?: boolean;
    onchange?: () => void;
  } = $props();

  const options = $derived(instances.flatMap((instance) => instance.models));
  const selected = $derived(options.find((model) => model.key === option?.key));

  // Reconcile changes to the worker or catalog without marking Settings edited.
  $effect(() => {
    const available = instances;
    const id = instanceId;
    const instance = available.find((i) => i.id === id) ?? available.find((i) => i.models.length > 0) ?? available[0];
    const models = instance?.models ?? [];
    const current = models.find((model) => model.key === option?.key);
    const next = preferred ?? current ?? models.find((model) => model.isDefault) ?? models[0];
    const nextId = preferred ? instanceKeyOf(preferred) : (instance?.id ?? "");

    if (id !== nextId) instanceId = nextId;

    if (option !== next) option = next;

    if (!current || current.key !== next?.key || (effort && !next?.efforts.some((level) => level.id === effort)))
      effort = undefined;

    if (serviceTier && serviceTier !== supportedServiceTier(next, serviceTier)) serviceTier = "";
  });

  function select(next: ModelOption | undefined) {
    if (!next) return;
    const id = instanceKeyOf(next);

    if (instanceId !== id) serviceTier = "";
    instanceId = id;
    option = next;
    effort = undefined;
    onchange?.();
  }

  function setEffort(next: string | undefined) {
    if (next === effort) return;
    effort = next;
    onchange?.();
  }

  function setSpeed(next: string | undefined) {
    if (next === serviceTier) return;
    serviceTier = next;
    onchange?.();
  }
</script>

{#if layout}{@render layout(controls)}{:else}{@render controls()}{/if}

{#snippet controls()}
  <div class="grid min-w-0 gap-3">
    {#if showHeading}<h3 class="text-base font-medium sm:text-sm">Model</h3>{/if}
    {#if options.length === 0}
      <Alert title="No models available">
        <a href="/settings/providers" class="rounded-md underline focus-ring"
          >Configure a model in Settings → Providers</a
        >.
      </Alert>
    {:else}
      <ModelControls
        {options}
        bind:option={() => selected, select}
        bind:effort={() => effort, setEffort}
        bind:serviceTier={() => serviceTier, setSpeed}
        allowCustom={false}
        showSpeed
        {disabled}
        class="min-h-11 flex-wrap"
      />
      {#if !selected && instanceId}
        <p class="text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400" role="status">
          No models are available for this instance. Choose a model from another instance.
        </p>
      {/if}
    {/if}
  </div>
{/snippet}
