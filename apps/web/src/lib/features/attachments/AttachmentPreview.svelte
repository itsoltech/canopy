<script lang="ts">
  import { untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { formatSize, formatVideoDuration } from "@canopy/domain";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import { runHoverIntent } from "#lib/shared/ui/safe-polygon.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import AudioPlayer from "./AudioPlayer.svelte";
  import Lightbox from "./Lightbox.svelte";
  import AttachmentContent from "./AttachmentContent.svelte";
  import AttachmentImage from "./AttachmentImage.svelte";
  import { attachmentUrl } from "./preview.ts";

  let {
    file,
    anchor,
    open = $bindable(false),
  }: {
    file: ui.Attachment;
    anchor: HTMLElement | undefined;
    open?: boolean;
  } = $props();

  const kind = $derived(attachmentPreviewKind(file));
  let dimensions = $state<{ width: number; height: number }>();

  const detail = $derived(
    [
      formatSize(file.sizeBytes),
      formatVideoDuration(file.durationMs),
      file.width && file.height
        ? `${file.width}×${file.height}`
        : dimensions
          ? `${dimensions.width}×${dimensions.height}`
          : file.mimeType,
    ]
      .filter(Boolean)
      .join(" · "),
  );

  let hover = $state(false);
  let text = $state<string>();
  let wrap = $state(true);
  let panel = $state<HTMLDivElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mode = $derived(devicePreferences.values.attachmentMarkdown);
  const isImage = $derived(kind === "image");
  const isText = $derived(kind === "text" || kind === "markdown");

  function close() {
    clearTimeout(timer);
    timer = undefined;
    hover = false;
  }

  function leave(event: PointerEvent) {
    clearTimeout(timer);

    if (event.pointerType !== "mouse") timer = setTimeout(() => (hover = false), 180);
  }

  function enter() {
    clearTimeout(timer);

    if (!untrack(() => open || hover)) timer = setTimeout(() => (hover = true), 300);
  }

  function imageLoaded(width: number, height: number) {
    dimensions = { width, height };
  }

  $effect(() => {
    const node = anchor;

    if (!node) return;

    const pointer = (event: PointerEvent) => {
      if (event.pointerType === "mouse") runHoverIntent(event, node, enter);
    };

    const focus = () => {
      if (node.matches(":focus-visible")) enter();
    };

    const blur = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !panel?.contains(event.relatedTarget)) close();
    };

    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };

    node.addEventListener("pointerenter", pointer);
    node.addEventListener("pointerleave", leave);
    node.addEventListener("focus", focus);
    node.addEventListener("blur", blur);
    node.addEventListener("pointerdown", close);
    node.addEventListener("keydown", escape);

    if (
      (node.matches(":hover") && matchMedia("(hover: hover) and (pointer: fine)").matches) ||
      node.matches(":focus-visible")
    )
      enter();

    return () => {
      close();
      node.removeEventListener("pointerenter", pointer);
      node.removeEventListener("pointerleave", leave);
      node.removeEventListener("focus", focus);
      node.removeEventListener("blur", blur);
      node.removeEventListener("pointerdown", close);
      node.removeEventListener("keydown", escape);
    };
  });

  $effect(() => {
    if (open) close();
  });

  $effect(() => {
    if (!hover) return;

    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };

    const focus = (event: FocusEvent) => {
      if (event.target instanceof Node && !anchor?.contains(event.target) && !panel?.contains(event.target)) close();
    };

    document.addEventListener("keydown", escape, true);
    document.addEventListener("focusin", focus);

    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("focusin", focus);
    };
  });

  $effect(() => {
    void file.id;
    text = undefined;
    dimensions = undefined;
  });
</script>

{#snippet downloadLink()}
  <a
    class="rounded-md px-2 py-1.5 text-sm/5 font-medium focus-ring hover:bg-zinc-950/5 dark:hover:bg-white/5 desktop:cursor-default"
    href={attachmentUrl(file, "download")}
    download={file.name}>Download</a
  >
{/snippet}

<Popover
  bind:open={hover}
  {anchor}
  label={file.name}
  placement="top-start"
  focusOnOpen={false}
  onHoverExit={close}
  scrollable={!isImage}
  class={isImage ? "has-[[role=alert]]:overflow-auto has-[[role=alert]]:overscroll-contain" : undefined}
>
  <div
    bind:this={panel}
    role="group"
    aria-label="Attachment preview"
    onpointerenter={() => clearTimeout(timer)}
    onpointerleave={leave}
    class={[
      "w-72 max-w-[calc(100vw-2rem)] gap-2 p-3",
      isImage ? "flex max-h-(--float-available-height) flex-col has-[[role=alert]]:max-h-none" : "grid",
    ]}
  >
    {#if kind === "video"}
      <button
        type="button"
        aria-label="Play {file.name}"
        onclick={() => (open = true)}
        class="relative grid min-h-36 place-items-center overflow-hidden rounded-lg bg-zinc-800 text-white focus-ring"
      >
        {#if file.hasThumbnail}
          <AttachmentImage
            src={attachmentUrl(file, "thumbnail")}
            entityId={file.id}
            class="absolute inset-0"
            imageClass="h-36 w-full object-cover"
          />
        {/if}
        <span class="relative flex items-center gap-2"><Icon name="play" />Play video</span>
      </button>
    {:else if kind === "audio"}
      <Button variant="ghost" size="sm" onclick={() => (open = true)}>
        <Icon name="musical-note" />Open audio
      </Button>
    {:else if kind === "image"}
      <AttachmentImage
        onload={imageLoaded}
        src={attachmentUrl(file, file.hasThumbnail ? "thumbnail" : "image")}
        entityId={file.id}
        class="h-36 min-h-0 grid-rows-1 rounded-lg bg-zinc-950/3 has-[[role=alert]]:h-auto has-[[role=alert]]:grid-rows-none dark:bg-white/5"
        imageClass="h-full min-h-0 w-full object-contain"
      />
    {:else if isText}
      <div class="max-h-40 overflow-hidden rounded-lg bg-zinc-950/3 p-2 dark:bg-white/5">
        <AttachmentContent {file} compact />
      </div>
    {/if}
    <div class="min-w-0 shrink-0">
      <p class={["font-medium", isImage ? "truncate" : "break-all"]}>{file.name}</p>
      <p class="text-xs/5 text-muted tabular-nums">{detail}</p>
    </div>
  </div>
</Popover><!-- No whitespace: the chip before it sits in text. -->{#if kind === "image" || kind === "video"}
  <Lightbox
    bind:open
    onload={imageLoaded}
    src={attachmentUrl(file, kind === "image" ? "image" : undefined)}
    video={kind === "video"}
    poster={kind === "video" && file.hasThumbnail ? attachmentUrl(file, "thumbnail") : undefined}
    entityId={file.id}
    name={file.name}
    {detail}
    download={attachmentUrl(file, "download")}
  />
{:else if kind === "audio"}
  <Popover bind:open {anchor} label={file.name} placement="top-start">
    {#key file.id}<AudioPlayer {file} />{/key}
  </Popover>
{:else if isText}
  <Dialog bind:open title={file.name} description={detail} size="output" fullscreen>
    <div class="grid min-w-0 gap-3">
      <div class="flex flex-wrap items-center gap-2">
        {#if kind === "markdown"}
          <SegmentedChoice
            label="Markdown view"
            options={[
              { value: "rendered", label: "Rendered" },
              { value: "source", label: "Source" },
            ]}
            bind:value={() => mode, (value) => devicePreferences.set("attachmentMarkdown", value)}
          />
        {/if}
        <Button
          variant="ghost"
          size="sm"
          disabled={text === undefined || (kind === "markdown" && mode === "rendered")}
          aria-pressed={wrap}
          onclick={() => (wrap = !wrap)}>Wrap lines</Button
        >
        <span class="inline-flex size-8 items-center justify-center"
          >{#if text !== undefined}<CopyButton {text} label="Copy text" />{/if}</span
        >
        {@render downloadLink()}
      </div>
      <div class="max-h-[65dvh] min-w-0 scroll-stable overflow-auto overscroll-contain">
        <AttachmentContent {file} source={mode === "source"} {wrap} onload={(preview) => (text = preview.text)} />
      </div>
    </div>
  </Dialog>
{/if}
