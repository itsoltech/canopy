<script lang="ts">
  import { goto } from "$app/navigation";
  import type { ui } from "@canopy/contracts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import type { ClassValue } from "svelte/elements";
  import { reviews } from "./reviews.ts";

  let {
    first,
    second,
    done,
    class: className,
  }: {
    first: ui.Thread;
    second?: ui.Thread;
    done?: () => void;
    class?: ClassValue;
  } = $props();

  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const scope = $derived(capabilities?.clientPreferencesScope);
  const project = $derived(overview.project(first.projectId));

  function compare() {
    if (!scope) return;
    const href = reviews(scope, first.projectId).start(first, second);
    done?.();
    void goto(href);
  }
</script>

{#if scope && project && project.kind !== "scratch" && !first.deletedAt && (!second || (second.projectId === first.projectId && !second.deletedAt))}
  <MenuItem class={className} icon="view-columns" onselect={compare}>Compare answers</MenuItem>
{/if}
