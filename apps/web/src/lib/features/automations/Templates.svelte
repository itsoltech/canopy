<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SettingsCard from "#lib/shared/ui/SettingsCard.svelte";
  import { starters, type Starter } from "@canopy/domain/automation-editor";

  let {
    autoOpen,
    disabled,
    onstart,
    class: className,
  }: {
    autoOpen: boolean;
    disabled: boolean;
    onstart: (id: Starter) => void;
    class?: ClassValue;
  } = $props();
</script>

<Disclosure open={autoOpen} summaryClass="px-1 text-sm font-medium text-muted" class={className}>
  {#snippet summary()}Start from a template{/snippet}
  <div class="pt-3">
    <SettingsCard class="grid grid-cols-1 md:grid-cols-2">
      {#each starters as option (option.id)}
        <button
          class="flex min-w-0 items-start gap-3 border-divider px-4 py-3 text-left focus-ring -outline-offset-2 not-first:border-t hover:bg-panel md:even:border-l md:nth-2:border-t-0"
          {disabled}
          onclick={() => onstart(option.id)}
        >
          <Icon name={option.icon} class="mt-0.5 shrink-0" />
          <span class="grid min-w-0 gap-0.5 text-sm/5">
            <span class="font-medium">{option.name}</span>
            <span class="text-pretty text-muted">{option.detail}</span>
          </span>
        </button>
      {/each}
    </SettingsCard>
  </div>
</Disclosure>
