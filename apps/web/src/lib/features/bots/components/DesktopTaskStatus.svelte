<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { AgentTool, type bots } from "@canopy/contracts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { interruptThread } from "#lib/features/threads/api.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { availablePreview, type BotPreview } from "../bot-previews.svelte.ts";

  let {
    turn,
    preview,
    taskNumber,
    class: className,
  }: {
    turn: bots.BotPreviewTurn;
    preview: BotPreview | undefined;
    taskNumber: number | undefined;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const thread = $derived(overview.threads.get(turn.threadId));
  const title = $derived(thread?.title || (taskNumber ? `Task ${taskNumber}` : "Untitled thread"));

  // A settled preview can still show the last frame after the app call has ended.
  const app = $derived(
    preview && !preview.settled && preview.activity.tool === AgentTool.DESKTOP && availablePreview(overview, preview)
      ? preview.activity.app.trim()
      : "",
  );

  const status = $derived(app ? `Using ${turn.desktopComputer} · ${app}` : `Working on ${turn.desktopComputer}`);
  let expanded = $state(false);
  let stopping = $state(false);
  let failed = $state(false);

  async function stop() {
    if (stopping) return;
    stopping = true;
    failed = false;

    try {
      await interruptThread(turn.threadId, turn.turnId);
    } catch {
      failed = true;
    } finally {
      stopping = false;
    }
  }
</script>

<div class={["flex min-w-0 items-start gap-2 py-2", className]}>
  <Disclosure
    bind:open={expanded}
    class="min-w-0 flex-1"
    summaryClass="min-h-8 text-base/6 pointer-coarse:min-h-12 hover:bg-hover sm:min-h-7 sm:text-sm/6"
    align="center"
  >
    {#snippet summary()}
      <span role="status" aria-atomic="true" class={["wrap-anywhere", !expanded && "line-clamp-2"]}>{status}</span>
      {#if taskNumber}
        <span class={["block text-sm/5 text-muted sm:text-xs/5", expanded ? "wrap-anywhere" : "truncate"]}>
          {title}
        </span>
      {/if}
    {/snippet}
    <div class="pt-1 pl-6 text-sm/5 wrap-anywhere">
      {#if !taskNumber}<p>{title}</p>{/if}
      <ButtonLink size="sm" variant="text" href="/threads/{encodeURIComponent(turn.threadId)}">Open thread</ButtonLink>
    </div>
  </Disclosure>
  <div class="flex shrink-0 items-center pointer-coarse:min-h-12">
    <Button
      size="sm"
      icon="stop"
      loading={stopping}
      aria-label={`Stop task${taskNumber ? ` ${taskNumber}` : ""} on ${turn.desktopComputer} · ${title}`}
      onclick={stop}
    >
      Stop task
    </Button>
  </div>
</div>
{#if failed}
  <p
    role="alert"
    class="pb-2 text-sm/5 text-rose-700 dark:text-rose-400"
    {@attach (element) => element.scrollIntoView({ block: "nearest" })}
  >
    Couldn’t stop the task. Try again.
  </p>
{/if}
