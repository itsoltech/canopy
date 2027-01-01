<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { linkIconDomain } from "#lib/shared/link-icon.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let { href, fallback = false, class: className }: { href: string; fallback?: boolean; class?: ClassValue } = $props();

  const domain = $derived(devicePreferences.values.linkIcons === "on" ? linkIconDomain(href) : undefined);
  let loaded = $state<string>();
</script>

{#if domain || fallback}
  <!-- Inline padding keeps the icon with the first word when a long link wraps. -->
  <span aria-hidden="true" class={["relative h-4 shrink-0 ps-4 select-none", className]}>
    <span class="absolute start-0 top-1/2 size-4 -translate-y-1/2">
      {#if !domain || loaded !== domain}
        <Icon name="globe-alt" size="md" />
      {/if}
      {#if domain}
        {#key domain}
          <img
            src={`/api/link-icon/${domain}`}
            alt=""
            width="16"
            height="16"
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            draggable="false"
            class={[
              "absolute inset-0 size-full rounded-xs object-contain dark:bg-white",
              loaded !== domain && "opacity-0",
            ]}
            onload={() => (loaded = domain)}
            onerror={() => (loaded = undefined)}
          />
        {/key}
      {/if}
    </span>
  </span>
{/if}
