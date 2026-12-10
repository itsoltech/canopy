<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import BotAvatar from "#lib/features/bots/components/BotAvatar.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SnapshotSources from "./SnapshotSources.svelte";
  import type { MissedReply } from "@canopy/client-state/room-activity";
  import type { Control } from "./api.ts";

  /**
   * What stays under a request once work on it ended, after its last message: who did not reply and
   * why, and a synthesis the owner can start again with a lead and the collected sources. Finished
   * replies speak for themselves and get no status here.
   */
  let {
    room,
    discussion,
    missed,
    retry,
    refresh,
    entries,
    participant,
    author,
    busy,
    oncontrol,
  }: {
    room: ui.BotRoom;
    discussion: ui.BotRoomDiscussion;
    missed: MissedReply[];
    retry: boolean;
    refresh: boolean;
    entries: ReadonlyMap<string, ui.BotRoomEntry>;
    participant: (botId: string) => ParticipantView;
    author: (id: string) => string;
    busy: boolean;
    oncontrol: (input: Control) => void;
  } = $props();

  const names = new Intl.ListFormat("en", { type: "conjunction" });
  let selectedLead = $state("");

  const act = (action: string) =>
    oncontrol({ action, discussionId: discussion.id, leadBotId: selectedLead || discussion.leadBotId });
</script>

<div class="grid min-w-0 gap-2 pt-2">
  {#each missed as reply (reply.key)}
    {@const who = names.format(reply.botIds.map(author))}
    {#if reply.failed}
      <div class="flex min-w-0 items-start gap-2">
        <BotAvatar participant={participant(reply.botIds[0] ?? "")} size="sm" state="error" />
        <div class="min-w-0 text-base/6 sm:text-sm/6">
          <p class="font-medium wrap-anywhere text-rose-700 dark:text-rose-400">
            {who}
            {reply.synthesis ? "couldn't write the synthesis" : "couldn't reply"}
          </p>
          {#if reply.detail}<p class="wrap-anywhere text-zinc-600 select-text dark:text-zinc-400">
              {reply.detail}
            </p>{/if}
        </div>
      </div>
    {:else}
      <p class="ms-9 text-xs wrap-anywhere text-muted">
        {who}
        {reply.synthesis ? "didn't write the synthesis." : "didn't reply."}
        {reply.detail}
      </p>
    {/if}
  {/each}
  {#if retry || refresh}
    <div class="ms-9 grid max-w-sm min-w-0 gap-2">
      {#if discussion.newerMaterial}<p class="text-sm">New replies are available since this snapshot.</p>{/if}
      {#if discussion.snapshotRevision}
        <SnapshotSources
          label="Collection snapshot"
          revision={discussion.snapshotRevision}
          sources={discussion.sources}
          missing={discussion.missingBotIds}
          {entries}
          {author}
        />
      {/if}
      <Field label="Synthesis lead"
        ><Select
          value={selectedLead || discussion.leadBotId}
          options={room.members.map((m) => ({ value: m.botId, label: author(m.botId) }))}
          onchange={(id) => (selectedLead = id)}
        /></Field
      >
      <div class="flex flex-wrap gap-2">
        {#if retry}<Button size="sm" disabled={busy} onclick={() => act("retry_synthesis")}>Retry synthesis</Button
          >{/if}
        {#if refresh}<Button size="sm" disabled={busy} onclick={() => act("refresh_synthesis")}
            >Refresh synthesis</Button
          >{/if}
      </div>
    </div>
  {/if}
</div>
