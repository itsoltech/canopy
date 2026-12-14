<script lang="ts">
  import type { CliTool } from "@canopy/contracts";
  import { agentToolIcons } from "@canopy/ui/provider-icons";
  import type { ClassValue } from "svelte/elements";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { providerKeyOf } from "#lib/features/threads/providers.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let { tool, class: className }: { tool: CliTool; class?: ClassValue } = $props();
  const provider = $derived(providerKeyOf(tool.provider));
  const icon = $derived(agentToolIcons.get(tool.toolId));
</script>

{#if provider}
  <ProviderIcon {provider} agentId={tool.agentId} class={className} />
{:else if icon}
  <Icon name={icon} size="md" class={className} />
{/if}
