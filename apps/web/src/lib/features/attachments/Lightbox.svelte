<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { windowModal } from "#lib/shared/ui/window-modal.ts";
  import { backdropDismiss } from "#lib/shared/ui/backdrop.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import { exitDuration } from "#lib/shared/ui/motion.ts";
  import AttachmentImage from "./AttachmentImage.svelte";
  import VideoPlayer from "./VideoPlayer.svelte";

  /**
   * An image at full size over the page (modal 06: `t-modal` scales in on --duration-fast, out on
   * --duration-quick). Escape, the backdrop or the close button closes it; the download link saves the file.
   */
  let {
    open = $bindable(false),
    src,
    name,
    detail = "",
    download,
    entityId,
    localHeic,
    onload,
    video = false,
    poster,
    alt,
    caption = "",
    controls,
    onNavigate,
  }: {
    open?: boolean;
    src: string;
    name: string;
    detail?: string;
    download?: string | undefined;
    entityId?: string;
    localHeic?: Blob | undefined;
    onload?: (width: number, height: number) => void;
    video?: boolean;
    poster?: string | undefined;
    alt?: string;
    caption?: string;
    controls?: Snippet;
    onNavigate?: (direction: number) => void;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let closing = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let zoomed = $state(false);

  $effect(() => () => clearTimeout(timer));

  $effect(() => {
    if (!dialog) return;

    if (open && !dialog.open) {
      zoomed = false;
      clearTimeout(timer);
      closing = false;
      dialog.showModal();
    }

    if (!open && dialog.open) {
      dialog.close();
      closing = true;
      timer = setTimeout(() => (closing = false), exitDuration(dialog));
    }
  });
</script>

<dialog
  use:windowModal
  bind:this={dialog}
  aria-label={name}
  class="t-modal top-(--window-safe-top) m-auto h-(--window-safe-height) max-h-none w-[min(96vw,100rem)] max-w-none overflow-visible bg-transparent p-0 py-3 backdrop:bg-zinc-950/80 dark:backdrop:bg-black/85"
  onclose={() => (open = false)}
  onkeydown={(event) => {
    if (!event.defaultPrevented && onNavigate && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      zoomed = false;
      onNavigate(event.key === "ArrowRight" ? 1 : -1);
    }
  }}
  {...backdropDismiss(() => (open = false))}
>
  {#if open || closing}
    <!-- A fixed frame: the media fills the space above, the panel keeps one width and is anchored to
      the bottom, so its controls stay put whatever the size of the image or the length of the caption.
      Empty space lets clicks through to the dialog, which closes it like the backdrop. -->
    <figure class="pointer-events-none flex h-full flex-col items-center gap-3">
      <div
        class={[
          "grid min-h-0 w-full flex-1 scroll-stable grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-auto rounded-lg",
          video && "[container-type:size]",
          zoomed ? "pointer-events-auto" : "place-items-center",
        ]}
      >
        {#if video}
          <VideoPlayer {src} {poster} active={open} label={name} />
        {:else}
          <AttachmentImage
            {src}
            alt={alt || name}
            {entityId}
            {localHeic}
            {onload}
            class={[
              "text-white *:pointer-events-auto",
              zoomed
                ? "min-h-full w-max min-w-full place-items-center"
                : "h-full w-full grid-rows-[minmax(0,1fr)] justify-items-center",
            ]}
            imageClass={[
              "rounded-lg object-contain outline-1 -outline-offset-1 outline-white/10",
              zoomed ? "max-w-none" : "max-h-full max-w-full",
            ]}
          />
        {/if}
      </div>
      <!-- Its own dark surface: readable over any page, also while the backdrop fades in. -->
      <figcaption
        class="pointer-events-auto grid w-full max-w-3xl min-w-0 shrink-0 gap-2 rounded-xl bg-zinc-950/90 p-3 text-base/6 text-white sm:text-sm/6"
      >
        {#if caption}<p class="max-h-[25vh] max-w-prose overflow-y-auto wrap-anywhere">{caption}</p>{/if}
        {@render controls?.()}
        <div class="grid min-w-0 gap-2 sm:flex sm:items-center sm:justify-between sm:gap-3">
          <span class="min-w-0">
            <span class="block truncate font-medium">{name}</span>
            {#if detail}<span class="block truncate text-white/60 tabular-nums">{detail}</span>{/if}
          </span>
          <span class="flex shrink-0 items-center justify-end gap-1">
            {#if !video}<button
                type="button"
                aria-pressed={zoomed}
                onclick={() => (zoomed = !zoomed)}
                class="min-h-12 min-w-20 rounded-md px-2 py-1.5 font-medium focus-ring hover:bg-white/10 sm:min-h-8"
                >{zoomed ? "Zoom out" : "Zoom in"}</button
              >
            {/if}
            {#if download}
              <a
                href={download}
                download={name}
                class="relative inline-flex min-h-12 items-center gap-1 rounded-md py-1.5 pr-2.5 pl-2 font-medium text-white focus-ring hover:bg-white/10 sm:min-h-8 desktop:cursor-default"
              >
                <Icon name="arrow-down" class="shrink-0 text-white" />Download
              </a>
            {/if}
            <button
              type="button"
              class="relative grid size-12 place-items-center rounded-md focus-ring hover:bg-white/10 sm:size-8"
              aria-label="Close"
              onclick={() => (open = false)}
            >
              <Icon name="x-mark" class="text-white" />
              <TouchTarget />
            </button>
          </span>
        </div>
      </figcaption>
    </figure>
  {/if}
</dialog>
