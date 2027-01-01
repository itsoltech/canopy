<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";

  /** The Bots section of the sidebar until bots exist: what they are, and the way to make the first one. */
  let { query = "", class: className }: { query?: string; class?: ClassValue } = $props();
  const settings = useSettings();
</script>

{#if query.trim()}
  <p
    class={["sidebar-row-padding py-2 text-sm/6 text-pretty wrap-anywhere text-zinc-500 dark:text-zinc-400", className]}
  >
    No bots yet, so nobody here answers to “{query}”.
  </p>
{:else}
  <EmptyState
    title="No bots yet"
    description={settings.tipsEnabled
      ? "Give a bot a role, like planning your day or reviewing code. You can start without a project."
      : undefined}
    class={className}
  >
    {#snippet action()}<ButtonLink href="/bots?create=1">Create bot</ButtonLink>{/snippet}
  </EmptyState>
{/if}
