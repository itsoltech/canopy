<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ui } from "@canopy/contracts";
  import MaterialFields from "./MaterialFields.svelte";
  import { humanizeKey } from "@canopy/domain/humanize";
  import { AttachmentDraft, limitsOf } from "#lib/features/attachments/draft.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { previewMaterial, type MaterialSelection } from "./api.ts";
  import { memberLabel } from "@canopy/client-state/room-members";

  let {
    room,
    selections = $bindable([]),
    previews = $bindable([]),
    open = $bindable(false),
  }: {
    room: ui.BotRoom;
    selections?: MaterialSelection[];
    previews?: ui.BotRoomMaterialPreview[];
    open?: boolean;
  } = $props();

  const settings = useSettings();
  const files = new AttachmentDraft(() => limitsOf(settings.attachmentLimits));

  let disposed = false;

  onDestroy(() => {
    disposed = true;
    files.clear();
  });

  let kind = $state("file");
  let source = $state("");
  let fields = $state<string[]>(["outcome"]);
  let fileRevision = $state(0);
  let busy = $state(false);
  let error = $state("");

  const names = [
    "tool",
    "outcome",
    "call_status",
    "observed_at",
    "approval",
    "report",
    "target_turn_status",
    "delivery",
    "run_at",
    "cancelled",
  ];

  const file = $derived(files.attached[0]);
  const sourceId = $derived(kind === "file" ? file?.attachment?.id : source.trim());
  const audience = $derived(room.members.map((member) => memberLabel(member, room.members)).join(", "));

  export function incomplete() {
    return busy || (kind === "file" ? Boolean(file || files.notice) : Boolean(source.trim()));
  }

  function discard() {
    files.clear();
    fileRevision++;
    source = error = "";
  }

  async function add() {
    if (!sourceId || busy) return;
    busy = true;
    error = "";

    const selection =
      kind === "operation" ? { operationId: sourceId, fields: [...fields] } : { attachmentId: sourceId, fields: [] };

    try {
      const preview = await previewMaterial(room, selection);

      if (disposed) return;

      if (
        selections.some(
          (item) =>
            (selection.attachmentId && item.attachmentId === selection.attachmentId) ||
            (selection.operationId && item.operationId === selection.operationId),
        )
      )
        throw new Error("This material is already attached.");
      previews = [...previews, preview];
      selections = [...selections, { ...selection, sourceRevision: preview.sourceRevision }];
      discard();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not preview this material. Choose it again.";
    } finally {
      busy = false;
    }
  }

  function remove(index: number) {
    selections = selections.filter((_, i) => i !== index);
    previews = previews.filter((_, i) => i !== index);
  }
</script>

<Disclosure bind:open summaryClass="py-1 text-sm font-medium">
  {#snippet summary()}Share material{selections.length ? ` (${selections.length})` : ""}{/snippet}
  <div class="grid gap-3 pt-2">
    <Field label="Source"
      ><Select
        bind:value={kind}
        onchange={discard}
        disabled={busy}
        options={[
          { value: "file", label: "Upload a file" },
          { value: "attachment", label: "Existing attachment" },
          { value: "operation", label: "Operation result" },
        ]}
      /></Field
    >
    {#if kind === "file"}
      {#key fileRevision}<Field label="File"
          ><Input
            type="file"
            disabled={busy}
            onchange={(e) => {
              files.clear();
              files.add(e.currentTarget.files ?? []);
            }}
          /></Field
        >
      {/key}
      {#if files.notice || file?.error}<Alert tone="error">{files.notice || file?.error}</Alert>{/if}
      {#if files.uploading}<p role="status" class="text-sm text-muted">Uploading…</p>{/if}
    {:else}
      <Field
        label={kind === "operation" ? "Operation ID" : "Attachment ID"}
        description="For project material, choose a source every member can access."
        ><Input bind:value={source} disabled={busy} /></Field
      >
    {/if}
    {#if kind === "operation"}
      <fieldset disabled={busy}>
        <legend class="mb-1.5 text-sm font-medium">Fields to share</legend>
        <div class="grid grid-cols-2 gap-1">
          {#each names as name (name)}
            <Checkbox
              name="operation-field"
              value={name}
              label={humanizeKey(name)}
              bind:checked={
                () => fields.includes(name),
                (checked) => (fields = checked ? [...fields, name] : fields.filter((f) => f !== name))
              }
            />
          {/each}
        </div>
      </fieldset>
    {/if}
    <div class="flex flex-wrap gap-2">
      <Button
        size="sm"
        loading={busy}
        disabled={!sourceId ||
          (kind === "operation" && !fields.length) ||
          !room.members.length ||
          selections.length >= 16}
        onclick={add}>Preview material</Button
      >
      {#if incomplete()}<Button size="sm" disabled={busy} onclick={discard}>Discard selection</Button>{/if}
    </div>
    {#if error}<Alert tone="error">{error}</Alert>{/if}
  </div>
</Disclosure>
{#if previews.length}
  <div class="grid gap-2 rounded-lg bg-zinc-950/4 p-3 text-sm dark:bg-white/5">
    <p class="wrap-anywhere">Sending shares this material with {audience}.</p>
    {#each previews as preview, index (selections[index]?.attachmentId ?? selections[index]?.operationId)}
      <div class="min-w-0 border-t border-divider pt-2">
        <div class="flex items-start justify-between gap-2">
          <strong class="wrap-anywhere">{preview.label}</strong><Button size="xs" onclick={() => remove(index)}
            >Remove</Button
          >
        </div>
        <p class="text-xs break-all text-muted">Revision {preview.sourceRevision}</p>
        <MaterialFields json={preview.previewJson} />
      </div>
    {/each}
  </div>
{/if}
