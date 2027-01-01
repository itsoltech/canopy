<script lang="ts">
  import { suggestId } from "@canopy/domain/pool-editor";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import AccessList from "../AccessList.svelte";

  let {
    pool = $bindable(),
    allProjects = $bindable(),
    editing,
    automationSupported,
    class: className,
  }: {
    pool: ui.WorkerPool;
    allProjects: boolean;
    editing: boolean;
    automationSupported: boolean;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();

  const projects = $derived(
    overview.ownProjects.filter((project) => project.kind === "project" && !project.archivedAt),
  );

  function rename(name: string) {
    if (!editing && (!pool.id || pool.id === suggestId(pool.name))) pool.id = suggestId(name);
    pool.name = name;
  }
</script>

<div class={["grid min-w-0 gap-4", className]}>
  <div class="grid min-w-0 items-start gap-4 sm:grid-cols-2">
    <Field label="Pool name">
      <Input
        data-autofocus
        name="poolName"
        maxlength={80}
        autocomplete="off"
        placeholder="Build workers"
        bind:value={() => pool.name, rename}
      />
    </Field>
    <Field
      label="Pool ID"
      description={editing ? "The ID stays the same when you edit a pool." : "You can’t change the ID later."}
    >
      <Input
        name="poolId"
        maxlength={63}
        autocomplete="off"
        spellcheck={false}
        readonly={editing}
        placeholder="build-workers"
        bind:value={pool.id}
      />
    </Field>
  </div>
  <AccessList kind="project" choices={projects} bind:selected={pool.projectIds} bind:all={allProjects} />
  <Checkbox
    name="automation"
    label="Allow automation"
    description={automationSupported
      ? "Set bot and agent permissions in the Automation step."
      : "Agents and bots with Full access can start workers without asking you."}
    bind:checked={pool.allowAutomation}
  />
</div>
