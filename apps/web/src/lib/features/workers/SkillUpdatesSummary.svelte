<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";
  import UpdateRowAction from "./UpdateRowAction.svelte";

  let {
    skills,
    compact = false,
    onclose,
  }: {
    skills: readonly ui.SkillUpdate[];
    compact?: boolean;
    onclose?: (() => void) | undefined;
  } = $props();
</script>

{#snippet rows()}
  {#each skills as skill (skill.id)}
    <div
      class={["flex min-w-0 items-center gap-2", compact ? "py-1.5" : "px-4 py-2"]}
      transition:expand={{ instantReduced: true }}
    >
      <Icon name="document-text" />
      <div class="min-w-0 flex-1">
        <p class={["font-medium wrap-anywhere", compact ? "text-xs/5" : "text-sm/5"]}>{skill.name}</p>
        <p class="text-xs/4 text-muted">Library v{skill.version}</p>
      </div>
      <UpdateRowAction {compact}
        ><IconButtonLink
          size="sm"
          icon="eye"
          href={`/settings/agent-environment?reviewSkill=${encodeURIComponent(skill.id)}#topic-skills`}
          label={`Review update to ${skill.name}`}
          onclick={onclose}
        /></UpdateRowAction
      >
    </div>
  {/each}
{/snippet}

{#if skills.length}
  <div transition:expand={{ instantReduced: true }}>
    {#if compact}
      <section class="border-t border-divider pb-1" aria-label="Skill updates">
        <h3 class="py-2 text-sm/5 font-semibold">Skill updates</h3>
        {@render rows()}
      </section>
    {:else}
      <SettingsGroup title="Skill updates">{@render rows()}</SettingsGroup>
    {/if}
  </div>
{/if}
