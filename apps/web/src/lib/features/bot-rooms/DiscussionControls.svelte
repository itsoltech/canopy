<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { humanizeEnum } from "@canopy/domain/humanize";
  import Button from "#lib/shared/ui/Button.svelte";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import SnapshotSources from "./SnapshotSources.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { localTime, pending, roomStatus } from "./room-view.ts";
  import type { Control } from "./api.ts";

  let {
    room,
    discussion,
    questions,
    jobs,
    entries,
    author,
    busy,
    oncontrol,
  }: {
    room: ui.BotRoom;
    discussion: ui.BotRoomDiscussion;
    questions: ui.BotRoomEntry[];
    jobs: ui.BotRoomAssignment[];
    entries: ReadonlyMap<string, ui.BotRoomEntry>;
    author: (id: string) => string;
    busy: boolean;
    oncontrol: (input: Control) => void;
  } = $props();

  const overview = useOverview();
  const workspace = $derived(overview.project(room.projectId)?.workspaces.find((w) => w.id === discussion.workspaceId));
  let selectedLead = $state("");
  const active = $derived(!room.archived && room.epoch === discussion.epoch && discussion.status !== "stopped");
  const collecting = $derived(discussion.status === "collecting");

  const working = $derived(
    collecting || discussion.status === "synthesizing" || jobs.some((job) => pending(job.status)),
  );

  const retry = $derived(
    discussion.status === "partial" &&
      jobs.some((job) => job.role === "synthesis" && !pending(job.status) && job.status !== "completed"),
  );

  const canSynthesize = $derived(
    active && !working && discussion.mode !== "opinions" && (retry || discussion.newerMaterial),
  );

  const status = $derived(roomStatus(discussion.status));

  function act(action: string, assignmentId?: string) {
    oncontrol({
      action,
      discussionId: discussion.id,
      assignmentId,
      ...(action.endsWith("synthesis") && { leadBotId: selectedLead || discussion.leadBotId }),
    });
  }
</script>

<div class="grid min-w-0 gap-2 border-t border-divider pt-3">
  <div class="flex flex-wrap items-center gap-2">
    <span role="status"><Badge compact tone={status[1]}>{status[0]}</Badge></span>
    {#if collecting && discussion.deadline}<span class="text-xs text-muted">Until {localTime(discussion.deadline)}</span
      >{/if}
    {#if discussion.leadBotId}<span class="text-sm wrap-anywhere">Lead · {author(discussion.leadBotId)}</span>{/if}
  </div>
  {#if discussion.mode === "consultation" && discussion.recipientBotIds.length}<p class="text-sm wrap-anywhere">
      Allowed consultants · {discussion.recipientBotIds.map(author).join(", ")}
    </p>{/if}
  {#if discussion.workspaceId}<p class="text-sm wrap-anywhere">
      Delegated workspace · {workspace?.label || workspace?.rootPath || "Unavailable workspace"}
    </p>{/if}
  {#each jobs as job (job.id)}
    {@const waiting =
      collecting &&
      job.status === "running" &&
      job.role === "consult" &&
      questions.some((q) => q.discussionId === discussion.id && q.authorBotId === job.botId)}
    {@const state = roomStatus(waiting ? "waiting" : job.status)}
    <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span class="min-w-0 font-medium wrap-anywhere">{author(job.botId)}</span>
      <span class="text-muted">{job.role === "consult" ? "Consultant" : humanizeEnum(job.role)}</span>
      <span role="status" aria-label={author(job.botId) + " · " + state[0]}
        ><Badge compact tone={state[1]}>{state[0]}</Badge></span
      >
      {#if active && pending(job.status)}<Button
          size="xs"
          variant="text"
          disabled={busy}
          aria-label={"Stop reply from " + author(job.botId)}
          onclick={() => act("stop_assignment", job.id)}>Stop reply</Button
        >{/if}
      {#if job.detail}<p class="basis-full text-xs wrap-anywhere text-muted">{job.detail}</p>{/if}
    </div>
  {/each}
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
  {#if discussion.newerMaterial}<p class="text-sm">New replies are available since this snapshot.</p>{/if}
  {#if canSynthesize}
    <Field label="Synthesis lead"
      ><Select
        value={selectedLead || discussion.leadBotId}
        options={room.members.map((m) => ({ value: m.botId, label: author(m.botId) }))}
        onchange={(id) => (selectedLead = id)}
      /></Field
    >
    <div class="flex flex-wrap gap-2">
      {#if retry}<Button size="sm" disabled={busy} onclick={() => act("retry_synthesis")}>Retry synthesis</Button>{/if}
      {#if discussion.newerMaterial}<Button size="sm" disabled={busy} onclick={() => act("refresh_synthesis")}
          >Refresh synthesis</Button
        >{/if}
    </div>
  {/if}
  {#if active && working}
    <div class="flex flex-wrap gap-2">
      {#if collecting}<Button size="sm" disabled={busy} onclick={() => act("close_collection")}>Close collection</Button
        >{/if}
      <Button size="sm" disabled={busy} onclick={() => act("stop_discussion")}>Stop request</Button>
    </div>
  {/if}
</div>
