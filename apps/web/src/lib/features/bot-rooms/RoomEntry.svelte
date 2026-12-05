<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { humanizeEnum } from "@canopy/domain/humanize";
  import Button from "#lib/shared/ui/Button.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import MaterialFields from "./MaterialFields.svelte";
  import { localTime } from "./room-view.ts";
  import type { Control } from "./api.ts";
  import FinishFinding from "./FinishFinding.svelte";

  let {
    entry,
    room,
    quoted,
    author,
    role,
    format,
    late,
    awaitingAnswer,
    findings,
    busy,
    onreply,
    oncontrol,
  }: {
    entry: ui.BotRoomEntry;
    room: ui.BotRoom;
    quoted: ui.BotRoomEntry | undefined;
    author: (id: string) => string;
    role: string | undefined;
    format: string | undefined;
    late: boolean;
    awaitingAnswer: boolean;
    findings: ui.BotFinishFinding[];
    busy: boolean;
    onreply: (entry: ui.BotRoomEntry) => void;
    oncontrol: (input: Control) => void;
  } = $props();

  const active = $derived(!room.archived && entry.epoch === room.epoch);

  const labels = new Map([
    ["question_to_owner", "Question for you"],
    ["workspace_report", "Workspace report"],
    ["correction", "Correction"],
    ["consultation", "Consultation"],
    ["note", "Note"],
  ]);

  const title = $derived(format || labels.get(entry.kind) || (role === "synthesis" ? "Synthesis" : ""));
</script>

<article id={"entry-" + entry.id} class="min-w-0 scroll-m-4">
  <div class="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
    <strong class="text-sm font-semibold wrap-anywhere"
      >{entry.kind === "workspace_report" ? "Canopy" : author(entry.authorBotId)}</strong
    >
    {#if title}<span class="text-sm text-muted">{title}</span>{/if}
    <time class="text-xs text-muted" datetime={entry.createdAt}>{localTime(entry.createdAt)}</time>
    {#if late}<span class="text-xs font-medium text-amber-700 dark:text-amber-300">After collection closed</span>{/if}
  </div>
  {#if entry.quoteEntryId && entry.quoteEntryId !== entry.discussionId}
    <blockquote class="mb-2 border-l-2 border-divider pl-3 text-sm text-muted">
      {#if quoted}<a class="line-clamp-2 rounded-sm focus-ring hover:underline" href={"#entry-" + quoted.id}
          >{author(quoted.authorBotId)} · {quoted.text}</a
        >
      {:else}Reply to an earlier message{/if}
    </blockquote>
  {/if}
  {#if entry.authorBotId}<Markdown text={entry.text} class="min-w-0 wrap-anywhere" />{:else}<p
      class="wrap-anywhere whitespace-pre-wrap"
    >
      {entry.text}
    </p>{/if}
  {#if entry.materials.length}
    <ul class="mt-2 grid gap-2 text-sm" role="list">
      {#each entry.materials as material (material.id)}
        <li class="rounded-lg border border-divider px-3 py-2">
          <Disclosure summaryClass="font-medium wrap-anywhere">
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
  {/if}
  {#each findings as finding (finding.id)}<div class="mt-2"><FinishFinding {finding} /></div>{/each}
  {#if !room.archived && (entry.kind !== "question_to_owner" || awaitingAnswer || !active)}<Button
      variant="text"
      size="xs"
      disabled={busy}
      onclick={() => onreply(entry)}>{awaitingAnswer ? "Answer question" : active ? "Reply" : "Share excerpt"}</Button
    >{/if}
</article>
