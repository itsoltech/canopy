<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { goto } from "$app/navigation";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import { continueImportedThread } from "#lib/features/imports/api.ts";
  import { agentCliName, continueImportLabel } from "@canopy/domain/import-look";

  /** Where the composer was: a thread imported from an agent CLI as history (docs/import.md) takes no turns. */
  let { thread, class: className }: { thread: ui.Thread; class?: ClassValue } = $props();

  let starting = $state(false);
  let error = $state("");

  /** A new thread here whose agent starts with a note about this history (docs/import.md). */
  async function continueHere() {
    starting = true;
    error = "";

    try {
      const next = await continueImportedThread(thread.id);

      if (next) await goto(`/threads/${next.id}`);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not start a new thread. Try again.";
    } finally {
      starting = false;
    }
  }

  const cli = $derived(agentCliName(thread.import?.agentCli ?? ""));
</script>

<section
  aria-label="Imported thread"
  class={[
    "flex min-h-32 flex-col justify-center gap-4 rounded-2xl bg-zinc-950/3 p-4 ring-1 ring-zinc-950/8 sm:p-5 dark:bg-white/3 dark:ring-white/8",
    className,
  ]}
>
  <div class="min-w-0">
    <h2 class="font-medium text-balance text-zinc-800 dark:text-zinc-200">Imported from {cli} as history</h2>
    <p class="pt-1 text-base/6 text-pretty text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
      The new thread starts with an excerpt of this conversation.
    </p>
    {#if thread.import?.sourceBranch}
      <p class="pt-1 text-sm/6 wrap-anywhere text-zinc-500 dark:text-zinc-400">
        Branch at import: {thread.import.sourceBranch}
      </p>
    {/if}
  </div>
  <div class="flex flex-wrap gap-2">
    <Button size="sm" variant="primary" icon="arrow-turn-down-right" loading={starting} onclick={continueHere}>
      {continueImportLabel(thread.import)}
    </Button>
    <ButtonLink size="sm" href="/settings/import" icon="arrow-down-tray">Imports</ButtonLink>
  </div>
  {#if error}<Alert tone="error">{error}</Alert>{/if}
</section>
