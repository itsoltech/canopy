<script lang="ts">
  import { markdownText } from "@canopy/domain/markdown";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import { formatCount, formatLocalDateTime } from "#lib/shared/format.ts";
  import { answerPage, type Preview, type AnswerPage, type ResultRef } from "./results.ts";
  import { sameAnswer } from "./reviews.ts";

  let {
    projectId,
    threadId,
    active,
    onselect,
    class: className,
  }: {
    projectId: string;
    threadId: string;
    active: ResultRef | undefined;
    onselect: (answer: Preview) => void;
    class?: ClassValue;
  } = $props();

  const controller = new AbortController();
  let answers = $state.raw<readonly Preview[]>([]);
  let next = $state.raw<AnswerPage["next"]>();
  let loading = $state(true);
  let failed = $state(false);

  async function load() {
    loading = true;
    failed = false;

    try {
      const page = await answerPage(projectId, threadId, controller.signal, next);

      if (controller.signal.aborted) return;
      answers = page.reset ? page.answers : [...answers, ...page.answers];
      next = page.next;
    } catch {
      failed = true;
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();

    return () => controller.abort();
  });
</script>

<div class={["grid min-w-0 gap-2 text-base/6 sm:text-sm/6", className]}>
  {#if answers.length}
    <ul
      role="list"
      aria-label="Completed answers"
      class="max-h-[45dvh] scroll-stable divide-y divide-divider overflow-y-auto"
    >
      {#each answers as answer (answer.turnId)}
        <li>
          <button
            type="button"
            class="grid w-full gap-1 rounded-lg px-3 py-2 text-left focus-ring hover:bg-zinc-950/5 aria-current:bg-brand-500/10 dark:hover:bg-white/5"
            aria-current={sameAnswer(active, answer) || undefined}
            onclick={() => onselect(answer)}
          >
            <span class="flex flex-wrap gap-x-3 font-medium">
              Turn {formatCount(answer.ordinal)}
              {#if answer.completedAt !== undefined}<span class="font-normal text-zinc-500 dark:text-zinc-400"
                  >{formatLocalDateTime(new Date(answer.completedAt))}</span
                >{/if}
              {#if sameAnswer(active, answer)}<span>Current</span>{/if}
            </span>
            <span class="line-clamp-3 wrap-anywhere"
              >{markdownText(answer.text.slice(0, 1000)) || "Open full answer"}</span
            >
          </button>
        </li>
      {/each}
    </ul>
  {:else if !loading && !failed}
    <p role="status">{next ? "No completed answers on this page" : "No completed answers. Choose another thread."}</p>
  {/if}
  {#if failed}<p role="alert">Could not load answers.</p>{/if}
  {#if failed || next || loading}
    <Button class="justify-self-start" size="sm" {loading} onclick={load}>
      {loading ? "Loading answers…" : failed ? "Retry" : "Load earlier answers"}
    </Button>
  {/if}
</div>
