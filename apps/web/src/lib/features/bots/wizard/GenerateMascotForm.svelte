<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { maxMascotPromptLength, parseCustomMascotShape } from "@canopy/domain/bot-mascot";
  import { HttpError } from "#lib/shared/http.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import MascotReferencePicker, { type MascotReference } from "./MascotReferencePicker.svelte";
  import type { MascotGeneration } from "./draft.ts";

  let {
    generation,
    disabled,
    generating = $bindable(false),
    onshape,
    class: className,
  }: {
    generation: MascotGeneration;
    disabled: boolean;
    generating?: boolean;
    onshape: (shape: string) => void;
    class?: ClassValue;
  } = $props();

  let prompt = $state("");
  let reference = $state.raw<MascotReference>();
  let readingReference = $state(false);
  const referenceImage = $derived(generation.allowReferenceImage ? reference?.data : undefined);

  const canGenerate = $derived(
    !disabled && !readingReference && !!generation.run && !!(prompt.trim() || referenceImage),
  );

  let error = $state<string>();
  let generated = $state(false);
  let pending: AbortController | undefined;

  function cancel() {
    pending?.abort();
    pending = undefined;
    generating = false;
  }

  $effect(() => {
    if (generation.run && !disabled) return cancel;
  });

  async function generate() {
    const text = prompt.trim();
    const source = generation;

    if (!source.run || !canGenerate || pending) return;
    const request = new AbortController();
    pending = request;
    generating = true;
    generated = false;
    error = undefined;

    try {
      const shape = await source.run({ prompt: text, ...(referenceImage && { referenceImage }) }, request.signal);

      if (request.signal.aborted || generation !== source || disabled) return;

      if (!parseCustomMascotShape(shape)) throw new Error("Invalid mascot shape");
      onshape(shape);
      generated = true;
    } catch (cause) {
      if (!request.signal.aborted)
        error =
          cause instanceof HttpError && [400, 409, 426, 502, 503].includes(cause.status)
            ? cause.message
            : "Could not generate a shape. Try again.";
    } finally {
      if (pending === request) {
        pending = undefined;
        generating = false;
      }
    }
  }
</script>

<div class={["grid min-w-0 gap-2", className]}>
  <Field label="Describe the shape" optional={referenceImage !== undefined}>
    <Textarea
      bind:value={prompt}
      name="mascotDescription"
      rows={2}
      maxlength={maxMascotPromptLength}
      placeholder="e.g. A round fox with pointed ears"
      resize={false}
      disabled={disabled || generating}
    />
  </Field>
  {#if generation.allowReferenceImage}
    <MascotReferencePicker bind:reference bind:reading={readingReference} disabled={disabled || generating} />
  {/if}
  <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <p role="status" class="min-w-0 flex-1 basis-36 text-sm/5 text-muted">
      {generating
        ? "Generating shape…"
        : generated
          ? "Preview updated."
          : (generation.unavailable ?? "Uses this bot’s model.")}
    </p>
    <div class="flex items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        class={generating ? undefined : "invisible"}
        disabled={!generating}
        onclick={cancel}>Cancel</Button
      >
      <Button size="sm" icon="sparkles" loading={generating} disabled={!canGenerate} onclick={generate}
        >Generate shape</Button
      >
    </div>
  </div>
  {#if error}<p role="alert" class="text-sm/5 text-rose-700 dark:text-rose-400">{error}</p>{/if}
</div>
