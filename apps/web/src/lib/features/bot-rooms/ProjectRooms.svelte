<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import type { ui } from "@canopy/contracts";
  import { plural } from "@canopy/domain/humanize";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import RoomEditor from "./RoomEditor.svelte";
  import { listRooms, roomHref } from "./api.ts";

  let { projectId }: { projectId: string } = $props();
  let rooms = $state.raw<ui.BotRoom[]>();
  let error = $state("");
  let open = $state(false);

  async function load() {
    error = "";

    try {
      rooms = await listRooms(projectId);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not load rooms. Try again.";
    }
  }

  onMount(() => {
    void load();
  });
</script>

<SettingsGroup title="Rooms">
  {#snippet actions()}<Button size="sm" icon="plus" onclick={() => (open = true)}>Create room</Button>{/snippet}
  {#if error}
    <Alert tone="error">{error}{#snippet actions()}<Button onclick={load}>Retry</Button>{/snippet}</Alert>
  {:else if rooms}
    {#each rooms as room (room.id)}
      <SettingsRow
        href={roomHref(room.id)}
        title={room.name}
        description={room.archived ? "Archived" : plural(room.members.length, "member")}
      />
    {:else}
      <SettingsRow title="No rooms yet" description="Create a room to share notes and ask project bots for advice." />
    {/each}
  {:else}<p class="px-4 py-3 text-sm text-muted" role="status">Loading rooms…</p>{/if}
</SettingsGroup>
<RoomEditor
  bind:open
  {projectId}
  onsaved={(view) => {
    if (view.room) void goto(roomHref(view.room.id));
  }}
/>
