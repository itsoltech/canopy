<script lang="ts">
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { fieldLabels } from "./layer-draft.svelte.ts";
  import type { CreativeEditor } from "./creative-editor.svelte.ts";
  import RenderDialog from "./RenderDialog.svelte";

  let { editor }: { editor: CreativeEditor } = $props();
  const id = $props.id();
  const draft = $derived(editor.draft);
  const target = $derived(draft?.target);
</script>

{#if editor.error}
  <div role="alert" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-divider px-3 py-1 text-sm">
    <span class="min-w-24 flex-1 wrap-anywhere">{editor.error}</span>
    {#if editor.running}
      <Button size="sm" onclick={() => editor.check()}>Check status</Button>
    {/if}
    {#if editor.job?.changed && !editor.running && !editor.archive}
      <Button size="sm" disabled={editor.busy} onclick={() => editor.prepare()}>Render preview</Button>
    {:else}
      <Button size="sm" onclick={() => editor.reload()}>Reload preview</Button>
    {/if}
    {#if !editor.running}<IconButton
        size="sm"
        label="Dismiss error"
        icon="x-mark"
        onclick={() => (editor.error = "")}
      />{/if}
  </div>
{/if}
{#if editor.running}
  <div role="status" class="flex min-h-11 shrink-0 items-center gap-2 border-t border-divider px-3 py-1 text-sm">
    <Spinner />
    <span class="min-w-0 flex-1">
      {#if editor.starting}Starting render…
      {:else if editor.cancelling}Stopping render…
      {:else}{editor.job?.changed ? "Source saved. " : ""}Rendering a new version…{/if}
    </span>
    <Button size="sm" disabled={editor.starting || editor.cancelling} onclick={() => editor.check(true)}
      >Stop render</Button
    >
  </div>
{:else if editor.loading || editor.notice}
  <div
    role="status"
    class="flex min-h-10 shrink-0 items-center gap-2 border-t border-divider px-3 py-1 text-sm text-muted sm:text-xs"
  >
    <span class="min-w-0 flex-1 wrap-anywhere">{editor.loading ? "Checking layer properties…" : editor.notice}</span>
    {#if !editor.loading && !editor.archive}
      <Button size="sm" disabled={editor.busy} onclick={() => editor.prepare()}>Render preview</Button>
    {/if}
  </div>
{:else if draft && target}
  <section aria-label="Layer properties" class="shrink-0 border-t border-divider bg-panel px-3 py-2 text-sm sm:text-xs">
    <div class="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
      {#if draft.alternatives.length > 1}
        <div role="group" aria-label="Edit source" class="flex gap-1">
          {#each draft.alternatives as item (item.role)}
            <Button
              size="xs"
              variant={target === item ? "secondary" : "ghost"}
              aria-pressed={target === item}
              disabled={target !== item && draft.dirty}
              onclick={() => draft.reset(item)}>{item.role === "owner" ? "Text" : "Style"}</Button
            >
          {/each}
        </div>
      {/if}
      <span class="min-w-16 flex-1 truncate text-muted" title={target.path}>{target.path}:{target.line}</span>
      {#if target.occurrences > 1}
        <span class="font-medium">Changes affect {target.occurrences.toLocaleString("en")} layers</span>
      {/if}
      {#if draft.layer.type === "title" && draft.alternatives.length === 1 && !target.editable.includes("text")}
        <span class="text-muted">Text comes from code or data.</span>
      {/if}
    </div>
    <div class="flex flex-wrap items-end gap-2">
      {#each target.editable as key (key)}
        <div
          class={key === "text"
            ? "min-w-0 grow basis-full @xl/studio:basis-44"
            : "min-w-0 flex-1 basis-20 @md/studio:max-w-36"}
        >
          <label for="{id}-{key}" class="mb-1 block font-medium">{fieldLabels[key]}</label>
          {#if key === "text"}
            <Textarea id="{id}-{key}" rows={1} bind:value={draft.fields.text} class="block max-h-36" />
          {:else}
            <Input
              type="number"
              id="{id}-{key}"
              aria-label={fieldLabels[key]}
              min={key === "fontSize" ? 0 : key === "durationInFrames" ? 1 : undefined}
              placeholder={key === "durationInFrames" ? String(draft.layer.durationInFrames) : "Auto"}
              steppers={false}
              bind:value={draft.fields[key]}
            />
          {/if}
        </div>
      {/each}
      <div class="ml-auto flex min-h-10 items-center gap-1 sm:min-h-9">
        <Button size="sm" variant="ghost" disabled={!draft.dirty} onclick={() => draft.reset()}>Reset</Button>
        <Button
          size="sm"
          variant="primary"
          disabled={!draft.changes || !draft.dirty || editor.busy}
          onclick={() => editor.review()}>Apply changes</Button
        >
      </div>
    </div>
    {#if !draft.changes}
      <p class="mt-1 text-muted" role="status">
        Check the values. Frame numbers must be whole numbers and duration must be positive.
      </p>
    {/if}
  </section>
{/if}
{#if editor.confirmation}
  {#key editor.confirmation}
    <RenderDialog {editor} request={editor.confirmation} />
  {/key}
{/if}
