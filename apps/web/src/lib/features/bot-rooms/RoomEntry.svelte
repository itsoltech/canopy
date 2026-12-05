<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { humanizeEnum } from "@canopy/domain/humanize";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import ChatBubble from "#lib/features/bots/components/ChatBubble.svelte";
  import MaterialFields from "./MaterialFields.svelte";
  import type { Control } from "./api.ts";
  import { localTime } from "./room-view.ts";
  import FinishFinding from "./FinishFinding.svelte";
  import SnapshotSources from "./SnapshotSources.svelte";

  let {
    entry,
    replyId,
    room,
    sender,
    entries,
    author,
    job,
    awaitingAnswer,
    findings,
    busy,
    onreply,
    oncontrol,
  }: {
    entry: ui.BotRoomEntry;
    replyId: string;
    room: ui.BotRoom;
    sender: ParticipantView | undefined;
    entries: ReadonlyMap<string, ui.BotRoomEntry>;
    author: (id: string) => string;
    job: ui.BotRoomAssignment | undefined;
    awaitingAnswer: boolean;
    findings: ui.BotFinishFinding[];
    busy: boolean;
    onreply: (entry: ui.BotRoomEntry) => void;
    oncontrol: (input: Control) => void;
  } = $props();

  const active = $derived(!room.archived && entry.epoch === room.epoch);
  const mine = $derived(!entry.authorBotId && entry.kind !== "workspace_report");
  const quoted = $derived(entries.get(replyId));

  const labels = new Map([
    ["question_to_owner", "Question for you"],
    ["workspace_report", "Workspace report"],
    ["correction", "Correction"],
    ["consultation", "Consultation"],
  ]);

  const title = $derived(labels.get(entry.kind) || (job?.role === "synthesis" ? "Synthesis" : ""));
  const reply = () => onreply(entry);
  const directReply = $derived(active && !busy && entry.kind !== "question_to_owner");
  const stamp = $derived(new Date(entry.createdAt));
  const inset = $derived(mine ? "ms-auto text-end" : "ms-9");
</script>

<div id={"entry-" + entry.id} class="min-w-0">
  {#if title || entry.afterCollectionClosed}
    <p class={[inset, "mb-1 px-3 text-xs font-medium text-muted"]}>
      {title}{#if title && entry.afterCollectionClosed}
        ·
      {/if}{entry.afterCollectionClosed ? "After collection closed" : ""}
    </p>
  {/if}
  {#if replyId}
    <div class={["flex min-w-0", mine ? "justify-end" : "ms-9"]}>
      <a
        href={"#entry-" + replyId}
        data-sveltekit-reload
        class="mb-1 inline-flex max-w-full items-center gap-1.5 rounded px-3 text-xs text-muted focus-ring hover:underline"
      >
        <Icon name="arrow-uturn-left" class="size-3.5 shrink-0" />
        <span class="truncate"
          >{quoted
            ? (quoted.kind === "workspace_report" ? "Canopy" : author(quoted.authorBotId)) +
              " · " +
              (quoted.text || "Shared material")
            : entry.quoteEntryId
              ? "Earlier message"
              : "Original request"}</span
        >
      </a>
    </div>
  {/if}
  {#if entry.text}
    <ChatBubble
      message={{
        id: entry.id,
        senderId: sender?.id ?? "me",
        at: Number.isNaN(stamp.valueOf()) ? undefined : stamp,
        text: entry.text,
      }}
      {sender}
      side={mine ? "end" : "start"}
      {mine}
      showName={!mine}
      onreply={directReply ? reply : undefined}
    />
  {/if}
  {#if entry.materials.length}
    <ul
      class={[inset, "mt-1 grid w-fit max-w-[min(100%,var(--chat-user-bubble-width))] gap-2 text-start text-sm"]}
      role="list"
    >
      {#each entry.materials as material (material.id)}
        <li class="rounded-xl border border-divider px-3 py-2">
          <Disclosure remember={"material-" + material.id} summaryClass="font-medium wrap-anywhere">
            {#snippet summary()}{material.label}{material.revoked ? " · Access ended" : ""}{/snippet}
            <div class="grid gap-1 pt-2 text-muted">
              {#if !material.revoked}<p class="break-all">Revision {material.sourceRevision}</p>{/if}
              {#if material.previewJson && !material.revoked}<MaterialFields
                  json={material.previewJson}
                />{:else if material.fields.length && !material.revoked}<p>
                  {material.fields.map(humanizeEnum).join(", ")}
                </p>{/if}
              {#if active && !material.revoked}<div>
                  <Button
                    size="xs"
                    disabled={busy}
                    onclick={() => oncontrol({ action: "revoke_material", materialId: material.id })}
                    >Revoke access</Button
                  >
                </div>{/if}
            </div>
          </Disclosure>
        </li>
      {/each}
    </ul>
    {#if !entry.text}
      <p class={[inset, "mt-1 px-3 text-xs text-muted"]}>
        <span class="sr-only">You · </span><time datetime={entry.createdAt}>{localTime(entry.createdAt)}</time>
      </p>
    {/if}
  {/if}
  {#if findings.length || (job?.role === "synthesis" && job.snapshotRevision && entry.kind !== "correction")}
    <div class={[inset, "mt-1 grid gap-2"]}>
      {#each findings as finding (finding.id)}<FinishFinding {finding} />{/each}
      {#if job?.role === "synthesis" && job.snapshotRevision && entry.kind !== "correction"}
        <SnapshotSources
          label="Sources for this synthesis"
          revision={job.snapshotRevision}
          sources={job.sources}
          missing={job.missingBotIds}
          {entries}
          {author}
        />
      {/if}
    </div>
  {/if}
  {#if !room.archived && (!active || awaitingAnswer || (!entry.text && directReply))}
    <div class={inset}>
      <Button variant="text" size="xs" disabled={busy} onclick={reply}
        >{!active ? "Share excerpt" : awaitingAnswer ? "Answer question" : "Reply"}</Button
      >
    </div>
  {/if}
</div>
