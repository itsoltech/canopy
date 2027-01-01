<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { fileName } from "@canopy/domain/file-references";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuGroup from "#lib/shared/ui/MenuGroup.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { sceneBytes } from "./scene/resources.ts";
  import type { ModelFile, ModelTarget } from "./load.ts";

  let {
    target,
    file,
    src,
    class: className,
  }: {
    target: ModelTarget;
    file: ModelFile;
    src: string;
    class?: ClassValue;
  } = $props();

  const slicers = window.canopyDesktop?.slicers;
  const controller = new AbortController();
  const name = $derived(fileName(file.relativePath || ("threadId" in target ? target.path : target.name)));
  let open = $state(false);
  let apps = $state.raw<Array<{ id: string; name: string }>>([]);
  let pending = $state(false);
  let notice = $state("");
  let error = $state("");

  $effect(() => {
    if (!open || !slicers) return;
    let active = true;
    notice = "Looking for slicers…";
    apps = [];
    void slicers
      .list()
      .then((items) => {
        if (!active) return;
        apps = items;
        notice = items.length ? "" : "Canopy found no supported slicers.";
      })
      .catch(() => {
        if (active) notice = "Could not check installed slicers. Try again.";
      });

    return () => {
      active = false;
    };
  });

  async function send(id?: string) {
    if (pending) return;
    pending = true;
    error = "";
    const { signal } = controller;

    try {
      const bytes = await sceneBytes(file, src, undefined, signal);

      if (signal.aborted) return;

      if (slicers && id) {
        await slicers.open(id, name, bytes);
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([bytes], { type: "model/3mf" }));
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
    } catch {
      error = id
        ? "Could not open the project. Refresh the file or download it."
        : "Could not download the project. Refresh the file and try again.";
    } finally {
      pending = false;
    }
  }

  onDestroy(() => controller.abort());
</script>

<div class={["flex flex-wrap items-center gap-2", className]}>
  {#if slicers}
    <DropdownMenu bind:open label="Send to" placement="bottom-end" class="w-60 max-w-[calc(100vw-1rem)]">
      {#snippet trigger(props)}
        <Button {...props} size="sm" disabled={pending} aria-busy={pending}
          >Send to {#if pending}<Spinner />{:else}<Icon name="chevron-down" />{/if}</Button
        >
      {/snippet}
      <MenuGroup label="Open a copy of the full project">
        {#if notice}<p role="status" class="px-2 py-1 text-sm text-muted">{notice}</p>{/if}
        {#each apps as app (app.id)}
          <MenuItem onselect={() => void send(app.id)}>{app.name}</MenuItem>
        {/each}
      </MenuGroup>
      {#if apps.length}<MenuSeparator />{/if}
      <MenuItem icon="arrow-down-tray" onselect={() => void send()}>Download 3MF</MenuItem>
    </DropdownMenu>
  {:else}
    <Button
      size="sm"
      variant="ghost"
      icon="arrow-down-tray"
      aria-label="Download 3MF"
      loading={pending}
      onclick={() => void send()}
    >
      <span class="hidden @sm:inline">Download 3MF</span>
    </Button>
  {/if}
  {#if error}<p role="alert" class="text-sm text-muted">{error}</p>{/if}
</div>
