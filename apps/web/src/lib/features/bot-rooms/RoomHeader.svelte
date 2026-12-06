<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { memberLabel } from "@canopy/client-state/room-members";
  import { botParticipant } from "@canopy/domain/bot-chat";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import AvatarStack from "#lib/features/bots/components/AvatarStack.svelte";
  import ChatProfileHeader from "#lib/features/bots/components/ChatProfileHeader.svelte";
  import SearchCommandsButton from "#lib/features/navigation/SearchCommandsButton.svelte";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import { roomParticipants } from "./room-view.ts";

  let {
    room,
    projectName,
    actions: roomActions,
    onedit,
  }: {
    room: ui.BotRoom | undefined;
    projectName: string | undefined;
    actions: Snippet;
    onedit: () => void;
  } = $props();

  const directory = $derived(new Map(botList.list.map((bot) => [bot.id, botParticipant(bot)])));
  const participants = $derived(room ? roomParticipants(room, directory) : []);

  const members = $derived(
    room && ["You", ...room.members.map((member) => memberLabel(member, room.members))].join(", "),
  );
</script>

<ChatProfileHeader
  title={room?.name ?? "Room"}
  actionLabel={room && `Edit ${room.name}`}
  onopen={room && !room.archived ? onedit : undefined}
>
  {#snippet avatar()}
    {#if participants.length}
      <AvatarStack
        {participants}
        size="lg"
        max={2}
        class="pointer-events-auto justify-center [--avatar-ring:var(--color-canvas)]"
      />
    {/if}
  {/snippet}
  {#snippet actions()}
    <SearchCommandsButton />{@render roomActions()}
  {/snippet}
  {#if room}
    <div class="mt-1 flex min-w-0 items-center justify-center gap-1.5 text-sm/5 text-muted sm:text-xs/4">
      <a
        href={`/settings/projects/${room.projectId}#topic-rooms`}
        title={projectName}
        class="min-w-0 truncate rounded focus-ring hover:text-ink hover:underline">{projectName ?? "Project rooms"}</a
      >
      <span aria-hidden="true">·</span>
      <span class="min-w-0 truncate" title={members}>{members}</span>
      {#if room.archived}<Badge compact>Archived</Badge>{/if}
    </div>
  {/if}
</ChatProfileHeader>
