<script lang="ts">
  import { untrack } from "svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import type { GuideHint } from "./guide-steps.ts";
  import { inDialog, reveal } from "./guide-targets.ts";
  import TipMenu from "./TipMenu.svelte";

  let {
    hint,
    modal,
    onend,
    inline = false,
    numberedDialog = false,
  }: {
    hint: GuideHint;
    modal?: HTMLDialogElement | undefined;
    onend: () => void;
    inline?: boolean;
    numberedDialog?: boolean;
  } = $props();

  let previousFocus: HTMLElement | undefined;
  let contentPanel: HTMLDivElement;

  function mountPanel(panel: HTMLElement) {
    // The parent keys the hint by dialog. Field edits must not move this same panel again.
    const dialog = untrack(() => modal);

    if (dialog) return inDialog(dialog, panel);
  }

  function end() {
    if (contentPanel?.contains(document.activeElement) && previousFocus?.isConnected)
      previousFocus.focus({ preventScroll: true });
    onend();
  }

  function escape(event: KeyboardEvent) {
    // Let menus and pickers handle Escape first. Keep the dialog and its form open.
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;

    if (event.target instanceof Element && event.target.closest("dialog:modal") !== (modal ?? null)) return;
    event.preventDefault();
    end();
  }
</script>

<svelte:window onkeydown={escape} />

{#snippet content()}
  <div
    bind:this={contentPanel}
    class={["mx-auto flex max-w-(--chat-width) items-center gap-2", !inline && "min-h-8 pointer-fine:min-h-0"]}
    onfocusin={(event) => {
      if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.contains(event.relatedTarget))
        previousFocus = event.relatedTarget;
    }}
  >
    <p
      class={[
        "min-w-0 flex-1 text-base/5 text-pretty wrap-anywhere sm:text-sm/5",
        !inline && "max-h-[max(4rem,24dvh)] overflow-y-auto",
      ]}
      role="status"
      aria-atomic="true"
    >
      {#key hint.text}
        <span class="block" in:swap>
          <strong class="mr-2 font-medium whitespace-nowrap text-muted tabular-nums"
            >{numberedDialog ? "Guide" : "Step"} {hint.step} of 3</strong
          >
          {hint.text}
        </span>
      {/key}
    </p>
    {#if hint.target}
      {@const target = hint.target}
      <Button
        size="sm"
        variant="text"
        aria-label="Show this step on screen"
        onpointerdown={(event) => event.preventDefault()}
        onclick={() => reveal(target)}>Show</Button
      >
    {/if}
    {#if !inline}
      <div
        data-guide-options
        class="flex flex-col items-center gap-1 sm:flex-row pointer-coarse:ms-2 pointer-coarse:gap-4 sm:pointer-coarse:gap-5"
      >
        <TipMenu />
        <IconButton
          label="End guide"
          size="sm"
          icon="x-mark"
          onpointerdown={(event) => event.preventDefault()}
          onclick={end}
        />
      </div>
    {/if}
  </div>
{/snippet}

{#if !inline}
  <div class="contents">
    <aside
      aria-label="Task guide"
      popover={modal ? "manual" : undefined}
      data-window-keep-drag={modal ? "" : undefined}
      class={[
        "density-chrome shrink-0 border-t border-divider bg-panel px-3 pt-2 composer-bottom text-ink sm:px-4",
        modal && "fixed inset-x-0 top-auto bottom-0 m-0 h-auto max-h-none w-auto max-w-none overflow-visible",
      ]}
      {@attach mountPanel}
    >
      {@render content()}
    </aside>
  </div>
{:else}
  {@render content()}
{/if}

<style>
  :global(dialog[data-guide-dialog]) {
    bottom: var(--guide-height);
    max-height: calc(var(--window-safe-height) - var(--guide-height));
  }

  :global([data-guide-current]:not(:focus-visible)) {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }

  @media (forced-colors: active) {
    :global([data-guide-current]) {
      outline-color: Highlight;
    }
  }
</style>
