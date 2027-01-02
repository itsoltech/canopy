<script lang="ts">
  import FinishFinding from "#lib/features/bot-rooms/FinishFinding.svelte";
  import { useThreadFindings } from "#lib/features/bot-rooms/finish-findings.svelte.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import type { TimelineRow } from "../timeline.ts";
  import BackgroundNoteRow from "./BackgroundNoteRow.svelte";
  import ChecksNoteRow from "./ChecksNoteRow.svelte";
  import WatchdogNoteRow from "./WatchdogNoteRow.svelte";
  import ItemNodeView from "./items/ItemNodeView.svelte";
  import UserMessageView from "./items/UserMessageView.svelte";
  import { deliveredSteerNote } from "@canopy/client-state/steer-note";
  import NoticeRow from "./NoticeRow.svelte";
  import TurnEnd from "./TurnEnd.svelte";
  import TurnInput from "./TurnInput.svelte";
  import TurnStart from "./TurnStart.svelte";
  import ShellMessage from "./ShellMessage.svelte";
  import ThreadPreparation from "./ThreadPreparation.svelte";
  import MessageTime from "./MessageTime.svelte";
  import { threadCreations } from "../thread-creation.svelte.ts";

  /**
   * One row of a thread's timeline: a turn's start, input or end, an item (with nested items; a message
   * steered into the turn as such), a notice.
   */
  let { row }: { row: TimelineRow } = $props();
  const findings = useThreadFindings();
  const directory = useThreadDirectory();

  const preparation = $derived(threadCreations.completed(directory.currentId));
  const input = $derived(row.kind === "input" ? row.turn : row.kind === "item" ? row.inputOf : undefined);

  // A steered message with quotes got them as a platform note: show its own text and the quotes instead.
  const steer = $derived(
    row.kind === "item" && row.steer && row.node.entry.item.content.case === "userMessage"
      ? directory.steer?.(row.node.entry.item.content.value.clientId)
      : undefined,
  );
</script>

{#if row.kind === "turn-start"}
  <TurnStart turn={row.turn} newDay={row.newDay} number={row.number} voiceDelegation={row.voiceDelegation} />
{:else if row.kind === "input"}
  <TurnInput turn={row.turn} text={row.turn.inputText} />
{:else if row.kind === "item" && row.inputOf && !row.node.voiceTranscript && row.node.entry.item.content.case === "userMessage"}
  <TurnInput
    itemId={row.node.entry.id}
    turn={row.inputOf}
    text={row.node.entry.item.content.value.text}
    attachments={row.node.entry.item.content.value.attachments}
  />
{:else if row.kind === "item" && row.steer && steer?.shellCommand !== undefined}
  <ShellMessage command={steer.shellCommand} result={steer.shellResult} />
{:else if row.kind === "item" && row.steer && steer?.backgroundItemIds.length}
  <BackgroundNoteRow itemIds={steer.backgroundItemIds} />
{:else if row.kind === "item" && row.steer && steer?.prChecks.length}
  <ChecksNoteRow notes={steer.prChecks} />
{:else if row.kind === "item" && row.steer && steer?.watchdogs.length}
  <WatchdogNoteRow notes={steer.watchdogs} />
{:else if row.kind === "item" && row.steer && row.node.entry.item.content.case === "userMessage"}
  {@const message = row.node.entry.item.content.value}
  <!-- An agent's steer: its own text (the agent got it after a platform note naming the sender) and who sent it. -->
  <UserMessageView
    itemId={row.node.entry.id}
    shortcuts={steer?.playfulShortcuts}
    viaMcp={steer?.viaMcp}
    message={steer
      ? {
          ...message,
          text: steer.text,
          mentions: steer.mentions,
          authorAgentId: steer.sourceThreadId || message.authorAgentId,
        }
      : message}
    files={steer?.attachments ?? []}
    quotes={steer?.quotes ?? []}
    note={deliveredSteerNote(steer)}
    sender={steer?.sender}
  />
  {#if steer?.createdAt}
    <MessageTime at={steer.createdAt} class="mt-1 hidden text-right [@media(hover:none)]:block" />
  {/if}
{:else if row.kind === "item"}
  <ItemNodeView node={row.node} />
{:else if row.kind === "notice"}
  <NoticeRow notice={row.notice} />
{:else}
  {#each findings?.().filter((f) => f.actorId === directory.currentId && f.sourceId === row.turn.id) ?? [] as finding (finding.id)}
    <div class="mb-2"><FinishFinding {finding} /></div>
  {/each}
  <TurnEnd turn={row.turn} result={row.result} answer={row.answer} />
{/if}

{#if input?.ordinal === 1 && preparation}
  <div class="mt-3"><ThreadPreparation steps={preparation.steps} done failed={Boolean(preparation.error)} /></div>
{/if}
