<script lang="ts">
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { pop, reorder } from "#lib/shared/ui/motion.ts";
  import { addCondition, missingConditions, OBJECTIVE_LIMIT } from "./goals.ts";

  /**
   * The goal as the end of a sentence: "Done when" leads into the objective, so it reads as a condition the
   * agent can check. Common checks join it with one click (and leave the list once the text has them).
   * Ctrl/Cmd+Enter submits the form. No frame of its own: it is the top of the goal popover.
   */
  let { value = $bindable("") }: { value?: string } = $props();

  const id = $props.id();
  let lead = $state(0);
  let textarea = $state<HTMLTextAreaElement>();
  const suggestions = $derived(missingConditions(value));
  const left = $derived(OBJECTIVE_LIMIT - value.length);

  function add(condition: string) {
    value = addCondition(value, condition);
    textarea?.focus();
    textarea?.setSelectionRange(value.length, value.length);
  }

  function keydown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
</script>

<div>
  <div class="relative">
    <label
      for={id}
      bind:clientWidth={lead}
      class="pointer-events-none absolute top-3 left-4 flex items-center gap-1.5 text-base/7 font-medium text-ink sm:text-[0.9375rem]/7"
      ><Icon name="flag" tone="inherit" class="text-sky-600 dark:text-sky-400" />Done when</label
    >
    <textarea
      {id}
      bind:this={textarea}
      bind:value
      name="objective"
      maxlength={OBJECTIVE_LIMIT}
      required
      placeholder="describe the finished result"
      style:text-indent="{lead + 6}px"
      class="block field-sizing-content max-h-72 min-h-10 w-full resize-none bg-transparent px-4 pt-3 pb-2 text-base/7 text-ink placeholder:text-zinc-500 focus:outline-none sm:text-[0.9375rem]/7"
      onkeydown={keydown}
      data-autofocus></textarea>
  </div>
  <div class="flex min-h-10 flex-wrap items-center gap-1.5 px-4 pb-3">
    {#each suggestions as condition (condition)}
      <button
        type="button"
        in:pop
        out:pop
        animate:reorder
        class="flex items-center gap-0.5 rounded-full bg-surface py-0.5 pr-2 pl-1 text-sm/5 text-zinc-600 ring-1 ring-divider focus-ring hover:text-ink hover:ring-zinc-950/15 dark:text-zinc-400 dark:hover:ring-white/20"
        aria-label="Add “{condition}”"
        onclick={() => add(condition)}
      >
        <Icon name="plus" size="xs" />{condition}
      </button>
    {/each}
    {#if left < 400}
      <span class="ml-auto text-sm/5 text-muted tabular-nums sm:text-xs/5">{left} left</span>
    {/if}
  </div>
</div>
