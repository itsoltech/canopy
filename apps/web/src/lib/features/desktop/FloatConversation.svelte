<script lang="ts">
  import { page } from "$app/state";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";

  let { menu = false, class: className }: { menu?: boolean; class?: ClassValue } = $props();
  const open = window.canopyDesktop?.openConversationWindow;
  const label = $derived(page.params.botId ? "Float chat on top" : "Float thread on top");
  let opening = $state(false);

  async function show() {
    if (!open || opening) return;
    opening = true;

    try {
      await open(page.url.pathname);
    } catch {
      toast("Couldn’t open the floating window. Try again.", { tone: "error" });
    } finally {
      opening = false;
    }
  }
</script>

{#if open}
  {#if menu}
    <MenuItem icon="window" onselect={show} class={className}>{label}</MenuItem>
  {:else}
    <IconButton icon="window" size="sm" {label} loading={opening} onclick={show} class={className} />
  {/if}
{/if}
