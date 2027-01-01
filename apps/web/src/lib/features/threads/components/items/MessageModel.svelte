<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { tick } from "svelte";
  import { fileName } from "@canopy/domain/file-references";
  import { modelFormat } from "@canopy/domain/thread-files";
  import { formatSize } from "@canopy/domain";
  import { attachmentUrl } from "#lib/features/attachments/preview.ts";
  import ModelPreview from "#lib/features/files/model/ModelPreview.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import { useFileLinks } from "#lib/shared/ui/markdown/file-links.ts";
  import { useThreadDirectory } from "../../thread-directory.ts";
  import ThreadModel from "#lib/features/files/model/ThreadModel.svelte";
  import { useModelPanel } from "#lib/features/files/model/model-panel.svelte.ts";
  import type { ModelView } from "@canopy/domain/model-view";
  import { useModelPreviews } from "./message-models.ts";
  import { useFeedFooterHeight } from "#lib/shared/ui/virtual/viewport.ts";

  let {
    path,
    itemId = "",
    attachment,
    command,
  }: { path: string; itemId?: string; attachment?: ui.Attachment; command?: ModelView } = $props();

  const panel = useModelPanel();
  const directory = useThreadDirectory();
  const links = useFileLinks();
  const selection = useModelPreviews();
  const footerHeight = useFeedFooterHeight();
  let container = $state<HTMLDivElement>();
  const id = $props.id();
  const target = $derived({ threadId: directory.currentId, path, itemId });
  const format = $derived(modelFormat(path));
  const name = $derived(fileName(path));
  const expanded = $derived(selection?.active === id);
  const label = $derived(expanded ? "Hide preview" : "Preview 3D");
  let preview = $state<ThreadModel>();
  let snapshot = $state.raw<ModelView>();

  function plan() {
    return command ? (panel?.().historical(itemId) ?? command) : panel?.().plan(path);
  }

  async function toggle() {
    if (!selection) return;
    snapshot = expanded ? undefined : plan();
    selection.active = expanded ? "" : id;
    await tick();

    if (selection.active === id && container?.isConnected) selection.reveal(container);
  }
</script>

{#if selection && format}
  <div
    bind:this={container}
    class="mt-2 w-full max-w-[42rem] min-w-0 scroll-mt-3 overflow-hidden rounded-xl border border-divider text-ink"
  >
    <div class="flex items-center gap-1 px-2 py-1.5 pointer-coarse:gap-3">
      <Button
        size="sm"
        variant="ghost"
        class="w-[9em]"
        icon={expanded ? "chevron-down" : "chevron-right"}
        aria-label="{label} {name}"
        aria-controls={expanded ? id : undefined}
        aria-expanded={expanded}
        onclick={toggle}>{label}</Button
      >
      <span class="min-w-0 flex-1 truncate text-sm font-medium sm:text-(length:--type-compact)" title={path}
        >{name}</span
      >
      {#if panel}
        <IconButton
          size="sm"
          icon="panel-right"
          label="Show {name} in side panel"
          onclick={() => panel().open(attachment ?? target, command && plan())}
        />
      {/if}
      {#if attachment}
        {#if !expanded}
          <span class="shrink-0 text-xs text-muted tabular-nums">{formatSize(attachment.sizeBytes)}</span>
        {/if}
        <IconButtonLink
          size="sm"
          label="Download {name}"
          icon="arrow-down-tray"
          href={attachmentUrl(attachment, "download")}
          download={name}
        />
      {:else}
        {#if expanded}
          <IconButton size="sm" label="Refresh model" icon="arrow-path" onclick={() => preview?.refresh()} />
        {/if}
        <IconButton size="sm" label="Open {name}" icon="arrow-top-right-on-square" onclick={() => links?.open(path)} />
      {/if}
    </div>
    {#if command?.caption}
      <p class="px-3 pb-2 text-sm wrap-anywhere text-muted sm:text-(length:--type-compact)">{command.caption}</p>
    {/if}
    {#if expanded}
      <div
        {id}
        style:--feed-footer="{footerHeight?.() ?? 0}px"
        class={[
          "t-rise relative border-t border-divider bg-panel",
          format === "glb" || format === "gltf" || format === "fbx"
            ? "h-[clamp(20rem,min(54dvh,100dvh-var(--feed-footer,0px)-11rem),34rem)]"
            : "h-[clamp(15rem,min(44dvh,100dvh-var(--feed-footer,0px)-15rem),28rem)] has-[[data-model-drawing]]:h-auto",
        ]}
      >
        {#if attachment}
          <ModelPreview
            inline
            {format}
            target={attachment}
            file={{ size: attachment.sizeBytes, sha256: attachment.sha256 }}
            src={attachmentUrl(attachment)}
          />
        {:else}
          <ThreadModel bind:this={preview} {target} {format} command={snapshot} />
        {/if}
      </div>
    {/if}
  </div>
{/if}
