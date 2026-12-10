<script module lang="ts">
  export const optionLetters = "ABCDEFGHIJ";
</script>

<script lang="ts">
  import type { QuestionView } from "@canopy/domain/bot-chat";
  import type { ClassValue } from "svelte/elements";
  import ChoiceControl from "#lib/shared/ui/ChoiceControl.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";

  let {
    options,
    multiple,
    selected,
    answering,
    disabled,
    expired,
    onselect,
    class: className,
  }: {
    options: QuestionView["options"];
    multiple: boolean;
    selected: readonly number[];
    answering?: string | undefined;
    disabled: boolean;
    expired: boolean;
    onselect: (index: number) => void;
    class?: ClassValue;
  } = $props();
</script>

<ul role="list" class={["grid gap-0.5", className]}>
  {#each options as option, index (option.id)}
    {@const chosen = selected.includes(index)}
    {#snippet content()}
      <span class="flex h-lh shrink-0 items-center">
        <span
          class={[
            "grid size-6 place-items-center rounded-md font-mono text-xs/none font-medium ring-1 sm:size-5",
            chosen && !multiple
              ? "bg-zinc-900 text-white ring-zinc-900 dark:bg-white dark:text-zinc-950 dark:ring-white"
              : "text-zinc-600 ring-zinc-950/15 dark:text-zinc-300 dark:ring-white/15",
          ]}>{optionLetters[index]}</span
        >
      </span>
      <span class="min-w-0 flex-1 wrap-anywhere">
        <span class="text-zinc-950 dark:text-white">{option.label}</span>
        {#if option.description}<span class="block text-zinc-500 dark:text-zinc-400">{option.description}</span>{/if}
      </span>
      {#if answering === option.id}<span class="flex h-lh items-center"><Spinner class="size-3.5" /></span>
      {:else if !multiple && chosen}<Icon name="check" class="h-lh shrink-0" label="Your answer" />{/if}
    {/snippet}
    <li>
      {#if multiple}
        <label
          class={[
            "flex items-start gap-3 rounded-xl px-3 py-2.5 text-base/6 has-checked:bg-zinc-950/5 sm:py-2 sm:text-sm/6 dark:has-checked:bg-white/8 pointer-coarse:min-h-12",
            !disabled && "cursor-pointer hover:bg-zinc-950/4 dark:hover:bg-white/5",
          ]}
        >
          {@render content()}
          <span class="flex h-lh shrink-0 items-center">
            <ChoiceControl
              type="checkbox"
              checked={chosen}
              {disabled}
              readOnlyVisual={disabled}
              aria-keyshortcuts={optionLetters[index]}
              onchange={() => onselect(index)}
            />
          </span>
        </label>
      {:else if expired}
        <div class="flex items-start gap-3 px-3 py-2.5 text-base/6 opacity-50 sm:py-2 sm:text-sm/6">
          {@render content()}
        </div>
      {:else}
        <button
          type="button"
          {disabled}
          aria-pressed={chosen}
          aria-keyshortcuts={optionLetters[index]}
          class={[
            "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left text-base/6 focus-ring not-disabled:hover:bg-zinc-950/4 aria-pressed:bg-zinc-950/5 sm:py-2 sm:text-sm/6 dark:not-disabled:hover:bg-white/5 dark:aria-pressed:bg-white/8 pointer-coarse:min-h-12",
            disabled && !chosen && "opacity-50",
          ]}
          onclick={() => onselect(index)}
        >
          {@render content()}
        </button>
      {/if}
    </li>
  {/each}
</ul>
