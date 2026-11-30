<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";

  /** Pack location controls on wide composers; reserve paired slots when wrapped. Permission stays separate. */
  let {
    projectControl,
    computerControl,
    workspaceControl,
    branchControl,
    permissionControl,
    hasWorkspace = true,
    stackPlacement = false,
    class: className,
  }: {
    projectControl?: Snippet;
    computerControl: Snippet;
    workspaceControl?: Snippet;
    branchControl?: Snippet;
    permissionControl: Snippet;
    hasWorkspace?: boolean;
    /** Give the project and worker their own rows in a narrow new-thread composer. */
    stackPlacement?: boolean;
    class?: ClassValue;
  } = $props();
</script>

<div class={["composer-context @container/context min-w-0", className]} data-composer-context>
  <div
    class={[
      "grid items-start gap-x-2",
      stackPlacement
        ? "grid-cols-[minmax(0,1fr)_fit-content(min(45%,13.5rem))]"
        : "grid-cols-[minmax(0,1fr)_minmax(0,min(65%,max(13.5rem,38cqw)))]",
    ]}
  >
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
            "grid min-h-(--control-chrome) min-w-0 items-center gap-1 max-sm:min-h-(--control-touch) @min-[44rem]/context:flex pointer-coarse:min-h-(--control-touch)",
            stackPlacement
              ? "grid-cols-[auto_minmax(0,1fr)] @min-[34rem]/context:grid-cols-[fit-content(min(45%,16rem))_minmax(0,1fr)] @min-[44rem]/context:flex-1"
              : "grid-cols-[min(7rem,50%)_minmax(0,1fr)] @min-[34rem]/context:grid-cols-2",
          ]}
        >
          <div
            class={[
              "min-w-0 @max-[34rem]/context:max-w-28 @min-[44rem]/context:max-w-40",
              stackPlacement && "@min-[44rem]/context:shrink-0",
            ]}
          >
            {@render workspaceControl()}
          </div>
          <div
            class={[
              "min-w-0",
              stackPlacement
                ? "@min-[44rem]/context:max-w-64 @min-[44rem]/context:flex-1"
                : "@min-[44rem]/context:max-w-56",
            ]}
          >
            {@render branchControl?.()}
          </div>
        </div>
      {/if}
    </div>
    <div class="flex min-h-8 min-w-0 items-center justify-end">{@render permissionControl()}</div>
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
