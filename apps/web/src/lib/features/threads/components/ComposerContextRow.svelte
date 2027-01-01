<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";

  /** Pack location controls on wide composers; reserve paired slots when wrapped. */
  let {
    projectControl,
    computerControl,
    workspaceControl,
    branchControl,
    permissionControl,
    reviewControl,
    hasWorkspace = true,
    stackPlacement = false,
    class: className,
  }: {
    projectControl?: Snippet;
    computerControl: Snippet;
    workspaceControl?: Snippet;
    branchControl?: Snippet;
    permissionControl?: Snippet | undefined;
    reviewControl?: Snippet | undefined;
    hasWorkspace?: boolean;
    /** Give the project and worker their own rows in a narrow new-thread composer. */
    stackPlacement?: boolean;
    class?: ClassValue;
  } = $props();

  const paired = $derived(permissionControl && reviewControl);

  const columns = $derived.by(() => {
    if (!permissionControl && !reviewControl) return;

    // Existing threads have room beside the computer name for both the current and next modes.
    if (paired && !projectControl) return "grid-cols-[minmax(0,1fr)_fit-content(70%)]";

    return [
      stackPlacement || reviewControl
        ? "grid-cols-[minmax(0,1fr)_fit-content(min(45%,13.5rem))]"
        : "grid-cols-[minmax(0,1fr)_minmax(0,min(65%,max(13.5rem,38cqw)))]",
      paired && "@min-[34rem]/context:grid-cols-[minmax(0,1fr)_min(46%,16.5rem)]",
    ];
  });
</script>

<div class={["composer-context @container/context min-w-0", className]} data-composer-context>
  <div class={["grid items-start gap-x-2", columns]}>
    <div class="grid min-w-0 items-center gap-x-1 gap-y-1 @min-[44rem]/context:flex pointer-coarse:gap-y-4">
      <div
        class={[
          "grid min-w-0 items-center gap-1 @min-[44rem]/context:flex",
          stackPlacement && "@min-[44rem]/context:max-w-[50%]",
          projectControl && (stackPlacement ? "grid-cols-1 @min-[34rem]/context:grid-cols-2" : "grid-cols-2"),
        ]}
      >
        {#if projectControl}<div class="min-w-0 @min-[44rem]/context:max-w-48">{@render projectControl()}</div>{/if}
        <div class="flex min-h-8 min-w-0 items-center @min-[44rem]/context:max-w-56">{@render computerControl()}</div>
      </div>
      {#if hasWorkspace && workspaceControl}
        <div
          class={[
            "grid min-h-(--control-chrome) min-w-0 items-center gap-1 max-sm:min-h-(--control-touch) pointer-coarse:min-h-(--control-touch)",
            stackPlacement
              ? "grid-cols-[min(7rem,45%)_minmax(0,1fr)] @min-[34rem]/context:grid-cols-[min(11rem,45%)_minmax(0,1fr)] @min-[44rem]/context:flex-1 @min-[44rem]/context:grid-cols-[min(10rem,45%)_minmax(0,1fr)]"
              : "grid-cols-[min(7rem,50%)_minmax(0,1fr)] @min-[34rem]/context:grid-cols-2 @min-[44rem]/context:flex",
          ]}
        >
          <div class="min-w-0 @max-[34rem]/context:max-w-28 @min-[44rem]/context:max-w-40">
            {@render workspaceControl()}
          </div>
          <div class={["min-w-0", stackPlacement ? "@min-[44rem]/context:max-w-64" : "@min-[44rem]/context:max-w-56"]}>
            {@render branchControl?.()}
          </div>
        </div>
      {/if}
    </div>
    {#if permissionControl || reviewControl}
      <div
        class={[
          "flex min-h-8 min-w-0 justify-end",
          paired
            ? "flex-col items-end gap-1 @min-[34rem]/context:flex-row @min-[34rem]/context:items-center pointer-coarse:gap-y-4"
            : "items-center",
        ]}
      >
        {@render permissionControl?.()}
        {#if reviewControl}
          <div class="flex max-w-full shrink-0">{@render reviewControl()}</div>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  /* Compact chrome set in captions (docs/ui-scale.md): only the controls under the editor; their menus are
     overlays with their own scale. */
  .composer-context :global(:is(button, [data-composer-branch]):not([popover] *)) {
    min-height: var(--control-chrome);
    gap: 0.25rem;
    font-size: var(--type-caption);
    line-height: 1rem;
  }

  .composer-context :global(:is(button, [data-composer-branch]):not([popover] *) > svg) {
    width: var(--icon-dense);
    height: var(--icon-dense);
  }

  .composer-context :global([data-project-mark]:not([popover] *)) {
    width: 1rem;
    height: 1rem;
    font-size: 0.5rem;
  }

  @media (max-width: 39.999rem), (pointer: coarse) {
    .composer-context :global(:is(button, [data-composer-branch]):not([popover] *)) {
      min-height: var(--control-touch);
    }
  }
</style>
