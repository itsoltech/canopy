<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import { provideDensity } from "./density.ts";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import { dismiss, toasts } from "./toast.svelte.ts";

  /**
   * Keep transient cards and app banners between the header and the conversation composer.
   * Only the visible cards take pointer events.
   */
  provideDensity("overlay");

  let {
    children,
    inDialog = false,
    layer = $bindable(),
  }: { children?: Snippet; inDialog?: boolean; layer?: HTMLDivElement } = $props();
</script>

<div
  bind:this={layer}
  popover={inDialog ? "manual" : undefined}
  data-dialog-toasts={inDialog || undefined}
  data-window-keep-drag={inDialog || undefined}
  class:window-toasts={!inDialog}
  class="toast-position density-overlay pointer-events-none fixed right-[max(1rem,env(safe-area-inset-right))] left-[max(1rem,env(safe-area-inset-left))] z-50 m-0 flex h-auto max-h-none w-auto max-w-none flex-col overflow-visible border-0 bg-transparent p-0 text-inherit sm:left-auto sm:w-96"
>
  <div
    class="toast-cards -mx-1 grid max-h-full shrink-0 content-start overflow-y-auto overscroll-y-contain px-1 pt-1 pb-2"
    role="status"
    aria-live="polite"
  >
    {#each toasts as entry (entry.id)}
      <div
        class={[
          "t-toast pointer-events-auto col-start-1 row-start-1 min-w-0 items-center self-start bg-white text-base/6 text-zinc-950 shadow-lg ring-1 ring-zinc-950/10 data-closing:pointer-events-none sm:text-sm/5 dark:bg-zinc-900 dark:text-zinc-100 dark:shadow-none dark:ring-white/10",
          entry.description
            ? "grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-2 rounded-xl p-3"
            : "flex w-fit max-w-full gap-x-2 gap-y-1 justify-self-end rounded-lg py-1.5 pr-1.5 pl-3 pointer-coarse:pr-3",
          !entry.description && entry.action && "flex-wrap",
        ]}
        data-closing={entry.closing || undefined}
      >
        <div class={entry.description ? "contents" : "flex min-w-0 items-center gap-2"}>
          <div class={entry.description ? "size-5 self-start py-1 [&>svg]:size-5" : "flex"}>
            <Icon
              size="md"
              name={entry.tone === "success"
                ? "check-circle"
                : entry.tone === "error"
                  ? "exclamation-circle"
                  : "information-circle"}
              tone="inherit"
              class={entry.tone === "success"
                ? "text-emerald-600 dark:text-emerald-400"
                : entry.tone === "error"
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-sky-600 dark:text-sky-400"}
            />
          </div>
          <p class="min-w-0 wrap-anywhere" class:font-medium={Boolean(entry.description)}>{entry.text}</p>
        </div>
        {#if entry.description}
          <p
            class="toast-description col-span-2 col-start-2 row-start-2 min-w-0 wrap-anywhere text-zinc-600 dark:text-zinc-400"
          >
            {entry.description}
          </p>
        {/if}
        <div class={entry.description ? "contents" : "ml-auto flex items-center gap-2 pointer-coarse:gap-4"}>
          {#if entry.action}
            {@const action = entry.action}
            <div class={entry.description ? "col-span-2 col-start-2 row-start-3 justify-self-end" : undefined}>
              <Button
                variant={entry.description ? "primary" : "text"}
                onclick={() => {
                  dismiss(entry.id);
                  action.run();
                }}
              >
                <span class={entry.description ? undefined : "text-accent underline underline-offset-2"}
                  >{action.label}</span
                >
              </Button>
            </div>
          {/if}
          <div class={entry.description ? "col-start-3 row-start-1 self-start" : undefined}>
            <IconButton icon="x-mark" label="Dismiss notification" onclick={() => dismiss(entry.id)} />
          </div>
        </div>
      </div>
    {/each}
  </div>
  {#if children}
    <div class="toast-extras -mx-1 grid content-start gap-2 overflow-y-auto overscroll-y-contain px-1 pt-1 pb-2">
      {@render children()}
    </div>
  {/if}
</div>

<style>
  .toast-position {
    --toast-header-inset: calc(
      max(3rem, var(--window-titlebar-height, 0px), env(safe-area-inset-top)) + var(--toast-header-clearance, 0px)
    );
    --toast-bottom-inset: max(1rem, env(safe-area-inset-bottom));
    top: calc(var(--toast-header-inset) + 0.75rem);
    bottom: var(--toast-bottom-inset);
    top: calc(
      max(var(--toast-header-inset), anchor(--toast-header bottom, 0px), anchor(--toast-thread-details bottom, 0px)) +
        0.75rem
    );
    bottom: max(var(--toast-bottom-inset), calc(anchor(--conversation-composer top, 0px) + 1rem));
  }

  @supports not (top: anchor(bottom)) {
    :global(body:has(.t-summary-pill)) .toast-position {
      --toast-header-clearance: 3rem;
    }
  }

  .toast-cards:empty,
  .toast-extras:empty {
    display: none;
  }

  .toast-description {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
  }

  /* The main document is inert behind a native modal. Keep one copy of these messages visible. */
  :global(body:has(dialog:modal [data-dialog-toasts]:popover-open)) .window-toasts,
  .toast-position[data-dialog-toasts]:not(:popover-open) {
    display: none;
  }
</style>
