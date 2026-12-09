<script lang="ts" module>
  export interface MascotReference {
    name: string;
    data: Uint8Array<ArrayBuffer>;
    mimeType: string;
  }
</script>

<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import {
    mascotReferenceImageError,
    mascotReferenceImageTypes,
    maxMascotReferenceImageBytes,
  } from "@canopy/domain/bot-mascot";
  import { sniff } from "@canopy/domain";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let {
    reference = $bindable(),
    reading = $bindable(false),
    disabled,
    class: className,
  }: {
    reference?: MascotReference | undefined;
    reading?: boolean;
    disabled: boolean;
    class?: ClassValue;
  } = $props();

  let picker: HTMLInputElement | undefined;
  let error = $state<string>();
  let preview = $state<string>();

  $effect(() => {
    if (!reference) {
      preview = undefined;

      return;
    }

    const url = URL.createObjectURL(new Blob([reference.data], { type: reference.mimeType }));
    preview = url;

    return () => URL.revokeObjectURL(url);
  });

  async function choose() {
    const file = picker?.files?.[0];

    if (picker) picker.value = "";

    if (!file || disabled || reading) return;
    error = undefined;

    if (file.size > maxMascotReferenceImageBytes) {
      error = "Choose an image up to 5 MiB.";

      return;
    }

    reading = true;

    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const issue = mascotReferenceImageError(data);

      if (issue) error = issue;
      else reference = { name: file.name, data, mimeType: sniff(data).mimeType };
    } catch {
      error = "Could not read the reference image. Choose a different image.";
    } finally {
      reading = false;
    }
  }

  function remove(event: MouseEvent) {
    const button = event.currentTarget;
    reference = undefined;
    error = undefined;

    if (button instanceof HTMLElement && document.activeElement === button) document.getElementById(triggerId)?.focus();
  }

  const triggerId = $props.id();
</script>

<div class={["grid min-w-0 gap-1", className]}>
  <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
    <Button
      id={triggerId}
      variant="ghost"
      size="sm"
      icon="paper-clip"
      {disabled}
      loading={reading}
      onclick={() => picker?.click()}
    >
      {reference ? "Replace image" : "Add reference image"}
    </Button>
    <input
      bind:this={picker}
      type="file"
      name="mascotReferenceImage"
      aria-label="Reference image"
      accept={mascotReferenceImageTypes.join(",")}
      {disabled}
      onchange={choose}
      hidden
    />
    {#if reference}
      <div class="flex min-w-0 flex-1 basis-36 items-center gap-2">
        {#if preview}
          <img src={preview} alt="" class="size-8 shrink-0 rounded-sm object-contain" />
        {/if}
        <span class="min-w-0 flex-1 truncate text-sm/5 text-muted" title={reference.name}>{reference.name}</span>
        <IconButton
          icon="x-mark"
          label="Remove reference image"
          size="sm"
          disabled={disabled || reading}
          onclick={remove}
        />
      </div>
    {/if}
  </div>
  {#if error}<p role="alert" class="text-sm/5 text-rose-700 dark:text-rose-400">{error}</p>{/if}
</div>
