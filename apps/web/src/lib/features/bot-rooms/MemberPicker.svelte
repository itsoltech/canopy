<script lang="ts">
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import { memberLabel, type RoomBot } from "@canopy/client-state/room-members";

  let {
    label,
    members,
    selected = $bindable([]),
    limit,
    disabled = false,
  }: {
    label: string;
    members: RoomBot[];
    selected?: string[];
    limit?: number;
    disabled?: boolean;
  } = $props();

  function toggle(id: string, checked: boolean) {
    selected = checked ? [...selected, id] : selected.filter((item) => item !== id);
  }
</script>

<fieldset class="min-w-0" {disabled}>
  <legend class="mb-1.5 text-sm font-medium">{label}</legend>
  <div class="grid max-h-52 gap-x-4 gap-y-1 overflow-y-auto rounded-lg border border-divider px-3 py-2 sm:grid-cols-2">
    {#each members as member (member.botId)}
      <Checkbox
        name={label}
        value={member.botId}
        label={memberLabel(member, members)}
        class="min-w-0 wrap-anywhere"
        disabled={disabled || (!!limit && selected.length >= limit && !selected.includes(member.botId))}
        bind:checked={() => selected.includes(member.botId), (checked) => toggle(member.botId, checked)}
      />
    {:else}
      <p class="text-sm text-muted sm:col-span-2">Give a bot access to this project in its settings.</p>
    {/each}
  </div>
</fieldset>
