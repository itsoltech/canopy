<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { ui } from "@canopy/contracts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Field from "#lib/shared/ui/Field.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import type { MessageInitShape } from "@bufbuild/protobuf";

  let {
    condition,
    value = $bindable(),
    class: className,
  }: {
    condition?: ui.ReleaseCondition | undefined;
    value?: MessageInitShape<typeof ui.SaveReleaseConditionSchema> | undefined;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const projects = $derived(overview.ownProjects.filter((p) => p.kind === "project" && !p.archivedAt));
  const workers = $derived(new Set(overview.workers.filter((w) => !w.nodeId && !w.revokedAt).map((w) => w.id)));
  let projectId = $state(untrack(() => condition?.projectId ?? ""));
  let threadId = $state(untrack(() => condition?.threadId ?? ""));
  let requirement = $state(untrack(() => condition?.requirement ?? ""));
  let blocker = $state(untrack(() => condition?.blocker ?? ""));

  const threads = $derived(
    [...overview.threads.values()].filter(
      (t) =>
        projectId &&
        t.projectId === projectId &&
        !t.nodeId &&
        workers.has(t.workerId) &&
        t.runtime === "worker" &&
        !t.deletedAt &&
        !t.archivedAt &&
        t.status !== "archived",
    ),
  );

  const selected = $derived(threads.find((t) => t.id === threadId));
  const title = (t: ui.Thread) => t.title || "Untitled thread";

  const detail = (t: ui.Thread) =>
    [overview.worker(t.workerId)?.name, t.worktree?.branch || t.checkoutHead?.branch, t.id.slice(-6)]
      .filter(Boolean)
      .join(" / ");

  const changed = $derived(
    condition?.evidence && (condition.threadId !== threadId || condition.requirement !== requirement.trim()),
  );

  $effect(() => {
    value =
      selected && requirement.trim() && projects.some((p) => p.id === projectId)
        ? { conditionId: condition?.id ?? "", projectId, threadId, requirement, blocker }
        : undefined;
  });
</script>

<div class={["grid min-w-0 grid-cols-1 gap-4", className]}>
  <Field label="Condition">
    <Textarea
      name="condition"
      bind:value={requirement}
      rows={2}
      maxlength={500}
      required
      data-autofocus
      placeholder="All API tests pass"
    />
  </Field>
  <Field label="Project">
    <Select
      name="project"
      options={projects.map((p) => ({ label: p.name, value: p.id }))}
      value={projectId}
      onchange={(id) => {
        if (projectId !== id) threadId = "";
        projectId = id;
      }}
      placeholder="Choose"
    />
  </Field>
  <Field label="Thread">
    <div class="min-w-0">
      <SearchPicker
        label="Choose a thread"
        placeholder="Search threads"
        items={threads}
        key={(t) => t.id}
        text={(t) => title(t) + " " + detail(t)}
        value={threadId}
        onselect={(t) => (threadId = t.id)}
      >
        {#snippet trigger(props)}
          <PickerTrigger
            {...props}
            icon="chevron-up-down"
            title={selected ? title(selected) : undefined}
            disabled={!projectId || !threads.length}
            text={selected ? title(selected) : projectId && !threads.length ? "No active threads" : "Choose"}
          />
        {/snippet}
        {#snippet option(t, state)}
          <PickerRow title={title(t)} detail={detail(t)} selected={state.selected} />
        {/snippet}
      </SearchPicker>
    </div>
  </Field>
  {#if !projects.length || (projectId && !threads.length)}
    <p class="text-sm text-zinc-600 dark:text-zinc-400">Choose a project with an active thread on this gateway.</p>
  {/if}
  <Field label="Blocker" optional>
    <Textarea
      name="blocker"
      bind:value={blocker}
      rows={2}
      maxlength={500}
      placeholder="Waiting for a security review"
    />
  </Field>
  {#if changed}<p role="status" class="text-sm text-amber-800 dark:text-amber-300">
      This change clears the evidence. Choose an answer again after saving.
    </p>{/if}
</div>
