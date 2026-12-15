<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { onMount, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import DiscordChoices from "./DiscordChoices.svelte";
  import { discordAccess } from "./api.ts";

  let {
    accountId,
    users = $bindable(),
    channels = $bindable(),
    disabled,
    rawIds,
    class: className,
  }: {
    accountId: string;
    users: string;
    channels: string;
    disabled: boolean;
    rawIds: Snippet;
    class?: ClassValue;
  } = $props();

  let directory = $state.raw<ui.ManageDiscordAccessResponse>();
  let loading = $state(false);
  let manual = $state(false);
  let error = $state("");

  async function refresh() {
    if (loading || manual || disabled) return;
    loading = true;
    error = "";

    try {
      directory = await discordAccess(accountId, { action: "directory" });

      if (!directory.connected) error = "The bot has no Discord connection. Reconnect it or enter IDs.";
    } catch {
      error = "Could not load Discord users and channels. Refresh or enter IDs.";
    } finally {
      loading = false;
    }
  }

  onMount(() => void refresh());
</script>

<svelte:window onfocus={refresh} />

<div class={["grid min-w-0 gap-3", className]}>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <p class="text-sm text-zinc-600 dark:text-zinc-400">These settings apply to messages only.</p>
    <div class="flex items-center gap-2">
      <Button
        size="sm"
        {disabled}
        onclick={() => {
          manual = !manual;
          if (!manual) void refresh();
        }}>{manual ? "Choose by name" : "Enter IDs"}</Button
      >
      {#if !manual}
        <IconButton
          label="Refresh Discord users and channels"
          size="sm"
          icon="arrow-path"
          {loading}
          {disabled}
          onclick={refresh}
        />
      {/if}
    </div>
  </div>
  {#if manual}
    {@render rawIds()}
  {:else}
    {#if error}<p role="status">{error}</p>{/if}
    <DiscordChoices
      label="Allowed authors"
      description="The bot accepts messages only from these users."
      action="Choose users"
      items={directory?.users ?? []}
      bind:value={users}
      {disabled}
    />
    <DiscordChoices
      label="Channels"
      description="Threads follow their channel."
      action="Choose channels"
      items={directory?.channels ?? []}
      bind:value={channels}
      {disabled}
    />
  {/if}
</div>
