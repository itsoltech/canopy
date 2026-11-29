<script lang="ts">
  import { untrack } from "svelte";
  import SkillSourceFiles from "./SkillSourceFiles.svelte";
  import SkillUpdateFiles from "./SkillUpdateFiles.svelte";
  import { SourceState } from "./source-state.svelte.ts";
  import type { EnvironmentState } from "./environment-state.svelte.ts";
  import EnvironmentSheet from "./EnvironmentSheet.svelte";

  let { environment }: { environment: EnvironmentState } = $props();

  const controller = new SourceState(untrack(() => environment));
  let open = $state(false);
  let skillId = $state("");
  const skill = $derived(environment.snapshot.skills.find((item) => item.id === skillId));

  export function show(id: string) {
    if (controller.busy || environment.busy) return;

    if (!environment.snapshot.skills.some((item) => item.id === id && item.source)) {
      environment.notice = "This skill no longer has an update to review.";

      return;
    }

    environment.error = "";
    skillId = id;
    open = true;
    void controller.check(id);
  }
</script>

{#if skill?.source}
  <EnvironmentSheet
    bind:open
    title={`Review update to “${skill.name}”`}
    steps={["Review upstream changes"]}
    busy={controller.busy || environment.busy}
    error={controller.error || skill.source.error || environment.error}
    submitLabel="Apply update and sync"
    submitDisabled={!controller.preview || controller.preview.source?.commit === skill.source.commit}
    onsave={async () => {
      await controller.apply(skillId);
      if (!controller.preview) open = false;
    }}
  >
    {#snippet children()}
      {#if controller.preview && controller.preview.source?.commit !== skill.source?.commit}
        {@const candidate = controller.preview.skills[0]?.artifact}
        <div class="grid min-w-0 gap-4 rounded-xl p-4 ring-1 ring-zinc-950/10 dark:ring-white/10">
          {#if !skill.source?.wellKnown}
            <p class="font-mono text-base wrap-anywhere sm:text-sm">
              {skill.source?.commit.slice(0, 12)} → {controller.preview.source?.commit.slice(0, 12)}
            </p>
          {/if}
          {#if candidate}
            {#if skill.artifact}<SkillUpdateFiles before={skill.artifact} after={candidate} />
            {:else}<SkillSourceFiles artifact={candidate} />{/if}
          {/if}
          <p class="text-base text-pretty text-zinc-500 sm:text-sm dark:text-zinc-400">
            Apply approves this exact frozen candidate. Roll back from Library version in the skill editor.
          </p>
        </div>
      {:else if controller.preview}<p role="status" class="text-base text-zinc-500 sm:text-sm dark:text-zinc-400">
          {skill.source?.wellKnown ? "Up to date" : "Up to date at this commit."}
        </p>{:else}<p class="text-base text-muted sm:text-sm">
          {controller.busy ? "Checking upstream…" : "No preview available. Close this sheet and check again."}
        </p>{/if}
    {/snippet}
  </EnvironmentSheet>
{/if}
