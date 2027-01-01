<script module lang="ts">
  const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

  // Keep the revision and extension together on a second line when the name doesn't fit.
  function splitName(name: string) {
    const characters = Array.from(graphemes.segment(name), ({ segment }) => segment);
    const revision = /(?:^|[-_ .])((?:v|rev)\d+(?:\.\d+)*)(\.[a-z0-9]{1,10})$/i.exec(name);
    // Prefer a separator with 10–19 characters left. Unbroken names keep the last 16.
    const boundary = characters.slice(-20, -10).findLastIndex((character) => /[-_ .]/.test(character));
    const split = characters.length <= 20 ? 0 : boundary < 0 ? -16 : boundary - 19;
    const suffix = revision ? revision[1]! + revision[2]! : "";
    const end = characters.slice(split).join("");
    const tail = suffix.length > end.length ? suffix : end;

    return {
      start: name.slice(0, name.length - tail.length),
      end: tail.slice(0, tail.length - suffix.length),
      revision: revision?.[1],
      extension: revision?.[2],
    };
  }
</script>

<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import { attachmentIcon } from "#lib/features/mentions/kinds.ts";
  import type { ui } from "@canopy/contracts";
  import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
  import AttachmentPreview from "./AttachmentPreview.svelte";
  import { formatVideoDuration } from "@canopy/domain";

  /** A preview and a download have separate targets. Without a preview the whole row downloads the file. */
  let {
    name,
    detail,
    label,
    href,
    file,
    class: className,
  }: {
    name: string;
    detail: string;
    label?: string | undefined;
    href?: string;
    file?: ui.Attachment;
    class?: ClassValue;
  } = $props();

  let anchor = $state<HTMLElement>();
  let open = $state(false);
  const kind = $derived(file ? attachmentPreviewKind(file) : "file");
  const parts = $derived(splitName(name));
  const fileLabel = $derived(label ? `${name}, ${label}` : name);

  const target =
    "flex min-w-0 flex-1 items-center gap-2 rounded-xl py-2 ps-2.5 pe-1.5 text-start focus-ring hover:bg-zinc-950/5 sm:gap-2.5 sm:ps-3 sm:pe-2 dark:hover:bg-white/5";
</script>

{#snippet body()}
  <Icon name={attachmentIcon(kind)} class="size-5" />
  <span class="min-w-0 wrap-anywhere">
    <span class="flex flex-wrap text-base/6 font-medium text-ink sm:text-sm/5">
      {#if file}
        {#if parts.start}<span class="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{parts.start}</span>{/if}
        <span class="min-w-0 text-balance whitespace-pre-wrap"
          >{parts.end}{#if parts.revision}<span class="inline-block max-w-full"
              ><strong class="font-semibold tabular-nums">{parts.revision}</strong>{parts.extension}</span
            >{/if}</span
        >
      {:else}{name}{/if}
    </span>
    <span class="block text-sm/5 text-muted tabular-nums sm:text-xs/5">
      {label ? `${label} · ` : kind === "markdown" ? "Markdown · " : ""}{detail}{file?.durationMs
        ? ` · ${formatVideoDuration(file.durationMs)}`
        : ""}
    </span>
  </span>
{/snippet}

{#if file && href}
  <div
    class={[
      "flex w-fit max-w-[min(100%,24rem)] items-center rounded-xl bg-surface ring-1 ring-divider ring-inset",
      className,
    ]}
  >
    {#if kind !== "file"}
      <button
        type="button"
        bind:this={anchor}
        aria-label="Open {fileLabel}"
        onclick={() => (open = true)}
        class={target}>{@render body()}</button
      >
      <div class="px-1.5 pointer-coarse:px-2 sm:pointer-coarse:px-2.5">
        <IconButtonLink
          {href}
          download={name}
          icon="arrow-down-tray"
          label="Download {fileLabel}"
          tooltipText="Download"
          size="sm"
        />
      </div>
    {:else}
      <a
        bind:this={anchor}
        {href}
        download={name}
        aria-label="Download {fileLabel}"
        class={[target, "desktop:cursor-default"]}
      >
        {@render body()}
        <Icon name="arrow-down-tray" class="mx-1.5" />
      </a>
    {/if}
  </div>
  <AttachmentPreview {file} {anchor} bind:open />
{:else}
  <div class={["flex min-w-0 items-center gap-2.5", className]}>{@render body()}</div>
{/if}
