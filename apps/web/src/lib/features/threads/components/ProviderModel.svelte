<script lang="ts">
  import type { Provider } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { effortDisplayName, modelDisplayName } from "@canopy/domain/model-name";
  import { modelOption } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { providerLabel } from "../labels.ts";
  import { providerKeyOf } from "../providers.ts";

  /**
   * What an agent runs on, inline: the provider's mark and the model (with the effort when given), e.g. for a
   * subagent or the sender of a message. Inherits the text size and color of its line.
   */
  let {
    provider,
    model,
    effort = "",
    workerId,
    providerProfileId = "",
    class: className,
  }: {
    provider: Provider;
    model: string;
    effort?: string;
    workerId?: string;
    providerProfileId?: string;
    class?: ClassValue;
  } = $props();

  const catalogs = useModelCatalog();
  const key = $derived(providerKeyOf(provider));
  const name = $derived(providerLabel(provider));

  const modelName = $derived.by(() => {
    if (!model) return `${name} default`;

    if (!key || !workerId) return modelDisplayName(model);

    return modelOption(key, providerProfileId, name, model, catalogs.of(workerId)).name;
  });

  const effortName = $derived(effortDisplayName(effort));
  const label = $derived(effortName ? `${modelName} · ${effortName}` : modelName);
</script>

<span class={["inline-flex min-w-0 items-center gap-1", className]} title={label}>
  {#if key}<ProviderIcon provider={key} label={name} size="sm" />{/if}
  <span class="truncate">{modelName}</span>
  {#if effortName}<span class="max-w-[60%] shrink-0 truncate">· {effortName}</span>{/if}
</span>
