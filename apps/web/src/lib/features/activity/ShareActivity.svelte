<script lang="ts">
  import { onDestroy } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { ui } from "@canopy/contracts";
  import { themeVariables } from "@canopy/ui/themes";
  import { schemeOf, themeOf } from "#lib/features/settings/appearance.ts";
  import { appearanceState } from "#lib/features/settings/appearance-state.svelte.ts";
  import { themeOverridesOf } from "#lib/features/settings/theme-customization.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { createActivityCard, type ActivityCardData } from "./share-card.ts";
  import {
    activityCardLayouts,
    activityCardPreset,
    activityCardStyles,
    appearanceCardPalette,
  } from "./share-card-options.ts";
  import type { ActivityCalendar, Metric } from "@canopy/client-state/owner-activity";

  let {
    report,
    calendar,
    metric,
  }: {
    report: ui.GetOwnerActivityResponse;
    calendar: ActivityCalendar;
    metric: Metric;
  } = $props();

  let open = $state(false);
  let format = $state("landscape");
  let style = $state("canopy");
  let card = $state.raw<{ file: File; src: string; data: ActivityCardData }>();
  let failed = $state(false);
  let sharing = $state(false);
  let retry: (() => void) | undefined;
  const systemDark = new MediaQuery("(prefers-color-scheme: dark)");

  const appearancePalette = $derived.by(() => {
    const appearance = appearanceState.preview?.options ?? appearanceState.values;
    const scheme = appearanceState.preview?.mode ?? schemeOf(appearanceState.values);
    const mode = scheme === "dark" || (scheme === "system" && systemDark.current) ? "dark" : "light";

    return appearanceCardPalette(themeVariables(themeOf(appearance, mode), mode, themeOverridesOf(appearance, mode)));
  });

  const layout = $derived(activityCardLayouts.find(({ value }) => value === format) ?? activityCardLayouts[0]);
  const data = $derived({ report, calendar, metric, layout, palette: paletteFor(style) });
  const ready = $derived(card?.data === data ? card : undefined);
  const canShare = $derived(!!card && !!navigator.share && navigator.canShare?.({ files: [card.file] }) === true);
  const canCopy = typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;

  function paletteFor(choice: string) {
    return choice === "appearance" ? appearancePalette : activityCardPreset(choice);
  }

  function clearCard() {
    if (card) URL.revokeObjectURL(card.src);
    card = undefined;
  }

  onDestroy(clearCard);

  $effect(() => {
    if (!open) return;
    const requested = data;
    let active = true;

    retry = () => {
      failed = false;
      void createActivityCard(requested).then(
        (file) => {
          if (!active) return;
          clearCard();
          card = { file, src: URL.createObjectURL(file), data: requested };
        },
        () => {
          if (active) failed = true;
        },
      );
    };

    retry();

    return () => {
      active = false;
    };
  });

  async function shareImage(file: File) {
    sharing = true;

    try {
      await navigator.share({ title: "My Canopy activity", files: [file] });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast("Could not share the image. Save it and attach it.", { tone: "error" });
    } finally {
      sharing = false;
    }
  }

  async function copyImage(file: File) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": file })]);
      toast("Image copied");
    } catch {
      toast("Could not copy the image. Save it and attach it.", { tone: "error" });
    }
  }

  function saveImage() {
    if (!ready) return;
    const link = document.createElement("a");
    link.href = ready.src;
    link.download = ready.file.name;
    link.click();
  }
</script>

<Popover
  bind:open
  label="Share activity"
  placement="top-end"
  sheet
  class="w-[28rem] max-w-[calc(100vw-1rem)]"
  onclose={clearCard}
>
  {#snippet trigger(props)}
    <Button {...props} icon="share">Share activity</Button>
  {/snippet}
  <div class="grid gap-3 p-3">
    <div class="flex flex-wrap items-end gap-x-3 gap-y-2">
      <div class="grid gap-1">
        <span aria-hidden="true" class="text-sm/5 font-medium">Layout</span>
        <SegmentedChoice label="Layout" bind:value={format} options={activityCardLayouts} />
      </div>
      <div class="min-w-36 flex-1">
        <Field label="Style">
          <Select bind:value={style} options={activityCardStyles}>
            {#snippet leading(option)}
              {@const palette = paletteFor(option.value)}
              <span
                aria-hidden="true"
                class="size-3.5 shrink-0 rounded-full border border-divider"
                style:background={`linear-gradient(135deg, ${palette.background} 50%, ${palette.heat[4]} 50%)`}
              ></span>
            {/snippet}
          </Select>
        </Field>
      </div>
    </div>
    <div class="relative grid h-60 place-items-center overflow-hidden rounded-lg bg-zinc-950/5 dark:bg-white/5">
      {#if card}
        <img
          src={card.src}
          alt={`${card.data.layout.label} Canopy activity card`}
          width={card.data.layout.width}
          height={card.data.layout.height}
          aria-hidden={!ready || undefined}
          class="absolute inset-0 size-full object-contain p-2"
          class:opacity-30={!ready}
        />
      {/if}
      {#if failed}
        <Alert tone="error" title="Could not create the activity image" class="relative mx-3">
          {#snippet actions()}<Button size="sm" onclick={() => retry?.()}>Try again</Button>{/snippet}
        </Alert>
      {:else if !ready}
        <p role="status" class="relative flex items-center justify-center gap-2 text-sm text-ink">
          <Spinner />Preparing image…
        </p>
      {/if}
    </div>
    <div class="flex flex-wrap items-center justify-end gap-2">
      {#if canShare}
        <Button
          icon="share"
          variant="primary"
          disabled={!ready}
          loading={sharing}
          onclick={() => ready && void shareImage(ready.file)}
        >
          Share image
        </Button>
      {/if}
      {#if canCopy}
        <Button
          icon="document-duplicate"
          variant={canShare ? "secondary" : "primary"}
          disabled={!ready}
          onclick={() => ready && void copyImage(ready.file)}
        >
          Copy image
        </Button>
      {/if}
      <Button
        icon="arrow-down-tray"
        variant={canShare || canCopy ? "secondary" : "primary"}
        disabled={!ready}
        onclick={saveImage}
      >
        Save PNG
      </Button>
    </div>
  </div>
</Popover>
