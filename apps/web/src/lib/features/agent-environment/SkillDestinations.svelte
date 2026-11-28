<script lang="ts">
  import { SKILL_HARNESSES, HARNESS_NAMES, isHarness } from "@canopy/domain/harnesses";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import AssignmentEditor from "./AssignmentEditor.svelte";

  let {
    skill = $bindable(),
    workers,
    harnesses = SKILL_HARNESSES,
    plugin = false,
    class: className,
  }: {
    skill: ui.LibrarySkill;
    workers: readonly ui.EnvironmentWorker[];
    harnesses?: readonly string[];
    plugin?: boolean;
    class?: ClassValue;
  } = $props();
</script>

<div class={["grid min-w-0 gap-5", className]}>
  <div class="flex flex-wrap gap-4" aria-label={plugin ? "Plugin harnesses" : "Skill harnesses"}>
    {#each harnesses as harness (harness)}
      <Checkbox
        name="skill-{harness}"
        label={isHarness(harness) ? HARNESS_NAMES[harness] : harness}
        bind:checked={
          () => skill.harnesses.includes(harness),
          (checked) =>
            (skill.harnesses = checked ? [...skill.harnesses, harness] : skill.harnesses.filter((h) => h !== harness))
        }
      />
    {/each}
  </div>
  <Checkbox
    name="skill-platform-home"
    label="Canopy agent sessions"
    description="Every isolated home for the selected harnesses."
    bind:checked={skill.platformHome}
  />
  <Checkbox
    name="skill-device-home"
    label="Device CLI too"
    description={plugin
      ? "Also manages plugin activation in the device's Claude or Codex home."
      : "Includes ~/.agents/skills for Codex. Other compatible harnesses may discover these user skills."}
    bind:checked={skill.deviceHome}
  />
  {#if skill.selector}<AssignmentEditor
      bind:selector={skill.selector}
      {workers}
      disabled={skill.overrides.filter((o) => o.disabled).map((o) => o.workerId)}
    />{/if}
</div>
