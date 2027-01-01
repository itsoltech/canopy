<script lang="ts">
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { highlightCitation } from "#lib/shared/ui/highlight-citation.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";

  let {
    answer,
    reveal,
  }: {
    answer: { questionId: string; text: string };
    reveal: (id: string) => Promise<boolean>;
  } = $props();

  async function showQuestion(button: HTMLButtonElement) {
    const feed = button.closest('[role="feed"]');
    const id = answer.questionId;

    if (!(await reveal(id))) return;
    const target = feed?.querySelector<HTMLElement>(`[data-key="${CSS.escape(id)}"] section`);

    if (target) highlightCitation(target);
  }
</script>

<div
  class="ms-auto w-fit max-w-[min(100%,var(--chat-user-bubble-width))] rounded-[1.25rem] bg-zinc-900 px-4 py-2 text-white dark:bg-zinc-100 dark:text-zinc-950"
>
  <button
    type="button"
    aria-label="Go to question for your answer"
    {@attach tooltip("Go to question")}
    class="relative flex items-center gap-1.5 rounded-sm text-sm/5 font-medium text-white/75 focus-ring hover:text-white hover:underline sm:text-xs/5 dark:text-zinc-700 dark:hover:text-zinc-950 pointer-coarse:before:absolute pointer-coarse:before:-inset-2"
    onclick={(event) => void showQuestion(event.currentTarget)}
  >
    <Icon name="arrow-uturn-left" tone="inherit" class="size-3.5" />
    Your answer
  </button>
  <p class="text-base/6 wrap-anywhere whitespace-pre-wrap select-text sm:text-sm/6">{answer.text}</p>
</div>
