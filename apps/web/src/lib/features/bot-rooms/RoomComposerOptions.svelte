<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { splitId } from "@canopy/domain/computers";
  import { plural } from "@canopy/domain/humanize";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { memberLabel } from "@canopy/client-state/room-members";
  import MemberPicker from "./MemberPicker.svelte";
  import type { RoomComposerDraft } from "./room-composer-draft.svelte.ts";

  let { room, project, draft }: { room: ui.BotRoom; project?: ui.Project | undefined; draft: RoomComposerDraft } =
    $props();

  const modes = [
    { value: "opinions", label: "Group message", description: "Everyone replies unless you mention specific bots." },
    {
      value: "synthesis",
      label: "Opinions and synthesis",
      description: "A lead summarizes the selected bots’ replies.",
    },
    { value: "consultation", label: "Shared task", description: "A lead can consult up to two other bots." },
    { value: "note", label: "Note", description: "Post to the room without asking for a reply." },
  ];

  const pool = $derived(room.members.filter((m) => draft.mode !== "consultation" || m.botId !== draft.lead));
  const workspaces = $derived(project?.workspaces.filter((item) => !splitId(item.id).node) ?? []);

  const turns = $derived(
    draft.mode === "consultation"
      ? draft.recipients(room).length
        ? 2 + Math.min(2, draft.recipients(room).length)
        : 1
      : draft.recipients(room).length + Number(draft.mode === "synthesis"),
  );
</script>

<Field label="Response format"><Select options={modes} bind:value={draft.mode} /></Field>
{#if draft.leadNeeded}
  <Field label="Lead"
    ><Select
      bind:value={draft.lead}
      placeholder="Choose a lead"
      options={room.members.map((m) => ({ value: m.botId, label: memberLabel(m, room.members) }))}
    /></Field
  >
{/if}
{#if draft.mode !== "note"}
  {#if draft.leadNeeded && (pool.length || draft.mode !== "consultation")}
    <MemberPicker
      label={draft.mode === "consultation" ? "Allow consultations with" : "Ask for a reply (up to 4)"}
      members={pool}
      limit={4}
      bind:selected={() => draft.recipients(room), (ids) => (draft.selected = ids)}
    />
  {/if}
  <Disclosure summaryClass="py-1 text-sm font-medium">
    {#snippet summary()}Deadline and workspace{/snippet}
    <div class="grid gap-3 pt-2">
      <Field label="Collection time (minutes)"
        ><Input type="number" bind:value={draft.minutes} min={1} max={1440} required /></Field
      >
      {#if workspaces.length}
        <Field
          label="Allow work in a project thread"
          description="A bot can start a read-only thread in this workspace. Everyone in the room gets its status report."
        >
          <Select
            bind:value={draft.workspace}
            options={[
              { value: "", label: "No workspace access" },
              ...workspaces.map((w) => ({
                value: w.id,
                label: w.label || w.rootPath,
                description: w.label && w.label !== w.rootPath ? w.rootPath : undefined,
              })),
            ]}
          />
        </Field>
      {/if}
    </div>
  </Disclosure>
  {#if turns}<p class="text-xs text-muted">Up to {plural(turns, "work turn")}.</p>{/if}
{/if}
