<script lang="ts">
  import type { Snippet } from "svelte";
  import IconButton from "./IconButton.svelte";
  import { windowModal } from "./window-modal.ts";
  import { backdropDismiss } from "./backdrop.ts";

  /**
   * Side panel from the left on the native `<dialog>` (mobile navigation); slides in and out (motion.css `t-drawer`).
   * `wide`: room for the navigation rail beside the sidebar.
   */
  let {
    open = $bindable(false),
    label,
    wide = false,
    children,
  }: { open?: boolean; label: string; wide?: boolean; children: Snippet } = $props();

  let dialog = $state<HTMLDialogElement>();

  $effect(() => {
    if (!dialog) return;

    if (open && !dialog.open) dialog.showModal();

    if (!open && dialog.open) dialog.close();
  });
</script>

<dialog
  use:windowModal
  bind:this={dialog}
  aria-label={label}
  onclose={() => (open = false)}
  {...backdropDismiss(() => (open = false))}
  class={[
    "t-drawer top-(--window-safe-top) m-0 h-(--window-safe-height) max-h-none w-full bg-transparent p-0 backdrop:bg-zinc-950/40 dark:backdrop:bg-black/60",
    wide ? "max-w-[26rem]" : "max-w-88",
  ]}
>
  <div
    class={[
      "relative flex h-full w-[calc(100%-3.5rem)] flex-col bg-panel text-ink shadow-xl ring-1 ring-divider dark:shadow-none",
      wide ? "max-w-[23rem]" : "max-w-80",
    ]}
  >
    <div class="absolute top-2.5 -right-12">
      <IconButton icon="x-mark" label="Close menu" variant="secondary" onclick={() => (open = false)} />
    </div>
    {@render children()}
  </div>
</dialog>
