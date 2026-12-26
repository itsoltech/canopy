<script lang="ts">
  import type { Mention, ui } from "@canopy/contracts";
  import { mentionLabel, formatVideoDuration } from "@canopy/domain";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { CHIP_ICON_CLASS, attachmentIcon } from "#lib/features/mentions/kinds.ts";
  import MentionChip from "#lib/features/mentions/MentionChip.svelte";
  import { attachmentChipClass, attachmentNameParts } from "./inline-chip.ts";
  import AudioPlayer from "./AudioPlayer.svelte";
  import AttachmentPreview from "./AttachmentPreview.svelte";
  import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
  import { attachmentUrl } from "./preview.ts";
  import InlineLink from "#lib/shared/ui/InlineLink.svelte";

  /**
   * A file the user placed in their message, where they placed it (docs/ui-api.md, "Załączniki w tekście"): the
   * composer's badge. Images and text open a preview; other files download. Hover shows content or metadata.
   * Without the file's record (an item of the transcript) it is a plain chip.
   */
  let { mention, file }: { mention: Mention; file: ui.Attachment | undefined } = $props();

  let open = $state(false);
  let anchor = $state<HTMLAnchorElement>();

  const name = $derived(file?.name ?? mentionLabel(mention));
  const previewKind = $derived(file && attachmentPreviewKind(file));

  const interactiveClass = [
    attachmentChipClass(),
    "focus-ring hover:bg-brand-600/14 dark:hover:bg-brand-400/18 desktop:cursor-default",
  ];
</script>

{#snippet body()}
  {@const parts = attachmentNameParts(name)}
  <Icon name={attachmentIcon(previewKind ?? mention.source)} class={CHIP_ICON_CLASS} />
  <span class="inline-flex min-w-0 items-baseline"><span class="truncate">{parts.stem}</span>{parts.extension}</span>
  {#if file?.durationMs}<span class="shrink-0 tabular-nums">{formatVideoDuration(file.durationMs)}</span>{/if}
{/snippet}

{#if file && previewKind === "audio"}{#key file.id}<AudioPlayer {file} />{/key}{:else if file && previewKind !== "file"}
  <InlineLink bind:element={anchor} class={interactiveClass} aria-label="Open {name}" onactivate={() => (open = true)}
    >{@render body()}</InlineLink
  >
{:else if file}
  <InlineLink
    bind:element={anchor}
    href={attachmentUrl(file, "download")}
    download={name}
    class={interactiveClass}
    aria-label="Download {name}">{@render body()}</InlineLink
  >
{:else}
  <MentionChip {mention} />
{/if}<!-- No whitespace after the chip: the message's own space separates it from the next. -->{#if file && previewKind !== "audio"}<AttachmentPreview
    {file}
    {anchor}
    bind:open
  />{/if}
