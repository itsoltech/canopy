<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { acpAgentBrand } from "@canopy/domain/acp-agents";
  import { providerIconMark } from "@canopy/ui/acp-agent-marks";
  import { providerColors } from "@canopy/ui/provider-icons";
  import type { ProviderKey } from "#lib/features/threads/providers.ts";

  /** Decorative unless `label` is given. */
  let {
    provider,
    agentId,
    label,
    size = "md",
    opacity = 1,
    color,
    class: className,
  }: {
    provider: ProviderKey;
    agentId?: string | undefined;
    label?: string | undefined;
    size?: "sm" | "md";
    class?: ClassValue;
    opacity?: number;
    color?: string | undefined;
  } = $props();

  const mark = $derived(providerIconMark(provider, provider === "ACP" ? acpAgentBrand(agentId)?.mark : undefined));
</script>

<svg
  viewBox={mark.viewBox}
  class={[
    "shrink-0",
    size === "sm" ? "size-3.5" : "size-4",
    "fill-(--provider-light) dark:fill-(--provider-dark)",
    className,
  ]}
  style:--provider-light={color ?? (provider === "CLAUDE" ? providerColors.CLAUDE : providerColors.light)}
  style:--provider-dark={color ?? (provider === "CLAUDE" ? providerColors.CLAUDE : providerColors.dark)}
  {opacity}
  aria-hidden={label ? undefined : "true"}
  role={label ? "img" : undefined}
  aria-label={label}
>
  {#each mark.paths as d (d)}
    <path {d} fill-rule={mark.fillRule} />
  {/each}
</svg>
