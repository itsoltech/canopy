<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import type { ImportState } from "./import-state.svelte.ts";
  import { categoryOf, libraryCategories } from "./library-categories.ts";
  import { counted } from "./labels.ts";

  let {
    imports,
    disabled,
    onstart,
    class: className,
  }: { imports: ImportState; disabled: boolean; onstart: () => Promise<void>; class?: ClassValue } = $props();

  const modes = [
    { value: "continue", label: "Continue where possible" },
    { value: "history", label: "History only" },
  ];

  const threads = $derived(imports.plannedThreads);

  const selected = $derived.by(() => {
    const counts = libraryCategories.flatMap((category) => {
      const items = imports.library.items.filter(
        (i) => categoryOf(i) === category.key && imports.library.isChosen(i.key),
      );

      if (!items.length) return [];

      if (category.key === "settings" && items.some((item) => item.kind !== "setting"))
        return [counted(items.length, "item")];

      return [counted(items.length, category.singular)];
    });

    if (threads === undefined) counts.unshift("Threads outside skipped directories");
    else if (threads > 0) counts.unshift(counted(threads, "thread"));

    return counts;
  });

  const label = $derived(
    imports.filtering || threads === undefined || !selected.length
      ? "Import selection"
      : selected.length === 1
        ? `Import ${selected[0]}`
        : `Import ${counted(threads + imports.library.count, "item")}`,
  );

  let submitting = $state(false);

  async function start() {
    if (disabled || submitting || !imports.canStart) return;
    submitting = true;

    try {
      if (await imports.start()) await onstart();
    } finally {
      submitting = false;
    }
  }
</script>

<div class={["flex min-w-0 flex-wrap items-end justify-end gap-3", className]}>
  {#if threads !== 0 && !imports.filtering}
    <div class="mr-auto grid min-w-0 gap-1.5">
      <SegmentedChoice
        label="Thread import mode"
        options={modes}
        disabled={imports.starting}
        class="flex-wrap"
        bind:value={() => imports.mode, (value) => (imports.mode = value === "history" ? "history" : "continue")}
      />
      <p class="text-base/6 text-muted sm:text-sm/6">
        {imports.mode === "history"
          ? "Keep threads as read-only history. You can continue in a new thread."
          : "Resume supported threads in Canopy. Other threads open as read-only history."}
      </p>
    </div>
  {/if}
  <div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
    {#if !imports.filtering && selected.length > 1}
      <p class="text-base/6 text-muted sm:text-sm/6">{selected.join(" · ")}</p>
    {/if}
    <Button
      variant="primary"
      icon="arrow-down-tray"
      disabled={disabled || !imports.canStart}
      loading={submitting}
      onclick={start}>{label}</Button
    >
  </div>
</div>
