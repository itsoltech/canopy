<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let { class: className }: { class?: ClassValue } = $props();
  const settings = useSettings();
  const gateway = useGatewayCapabilities();
  const href = "/projects/releases";
  const active = $derived(page.url.pathname === href);
</script>

{#if settings.moduleEnabled("threads") && gateway?.supportsMethod("GetReleasePlans") !== false && gateway?.supportsMethod("ChangeReleasePlan") !== false}
  <a
    {href}
    aria-current={active ? "page" : undefined}
    class={[
      "flex min-h-11 items-center gap-2.5 rounded-lg text-base font-medium text-zinc-900 focus-ring sm:text-sm dark:text-zinc-100",
      active ? "bg-zinc-950/6 dark:bg-white/8" : "hover:bg-zinc-950/4 dark:hover:bg-white/4",
      className,
    ]}
  >
    <span class="grid size-6 shrink-0 place-items-center"><Icon name="flag" /></span>
    Releases
  </a>
{/if}
