<script lang="ts">
  import { untrack } from "svelte";
  import { validExactThreadFilePath } from "@canopy/domain/thread-files";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import type { Confirmation, CreativeEditor } from "./creative-editor.svelte.ts";
  import { fieldLabels } from "./layer-draft.svelte.ts";

  let { editor, request }: { editor: CreativeEditor; request: Confirmation } = $props();
  const recipe = untrack(() => request.inspection.recipe);
  let entry = $state(recipe?.entry ?? "");
  let propsFile = $state(recipe?.props ?? "");
  let open = $state(true);
  const local = (path: string) => (path.startsWith("./") ? path : "./" + path);

  const valid = $derived(
    validExactThreadFilePath(local(entry)) &&
      /\.[cm]?[jt]sx?$/i.test(entry) &&
      (!propsFile || (validExactThreadFilePath(local(propsFile)) && /\.json$/i.test(propsFile))),
  );

  function submit() {
    if (!valid || !open) return;
    void editor.start(request, {
      entry: local(entry),
      ...(propsFile && { props: local(propsFile) }),
      scale: recipe?.scale ?? 0.5,
    });
  }
</script>

<Dialog
  bind:open
  title={request.edit ? "Save changes and render?" : "Render a new version?"}
  onexited={() => {
    if (editor.confirmation === request) editor.confirmation = undefined;
  }}
>
  <div class="grid min-w-0 gap-4 text-base/6 sm:text-sm/5">
    {#if request.edit}
      {@const edit = request.edit}
      <div class="grid gap-1">
        <p class="font-medium wrap-anywhere">{edit.path}</p>
        <dl class="max-h-[25dvh] overflow-auto">
          {#each request.inspection.targets.find((item) => item.role === edit.role)?.editable ?? [] as field (field)}
            {#if edit.changes[field] !== undefined}
              <div class="flex items-baseline gap-4">
                <dt class="w-28 shrink-0 text-muted">{fieldLabels[field]}</dt>
                <dd class="min-w-0 wrap-anywhere whitespace-pre-wrap">
                  {edit.changes[field] === "" ? "Empty text" : edit.changes[field]}
                </dd>
              </div>
            {/if}
          {/each}
        </dl>
        {#if request.occurrences && request.occurrences > 1}
          <p>All {request.occurrences.toLocaleString("en")} layers that use this code will change.</p>
        {/if}
      </div>
    {/if}
    {#if recipe}
      <div class="grid gap-1">
        <p class="wrap-anywhere"><span class="text-muted">Entry file</span> {recipe.entry}</p>
        {#if recipe.props}<p class="wrap-anywhere"><span class="text-muted">Input props</span> {recipe.props}</p>{/if}
      </div>
    {:else}
      <Field label="Remotion entry file" description="Use a path from the workspace folder.">
        <Input bind:value={entry} placeholder="./src/index.tsx" spellcheck={false} />
      </Field>
      <Field label="Input props file" optional>
        <Input bind:value={propsFile} placeholder="./props.json" spellcheck={false} />
      </Field>
    {/if}
    {#if request.otherDrafts}<p>Rendering a new version discards other unsaved changes in this preview.</p>{/if}
    <p>Rendering runs project code with full access to the worker account. Only render projects you trust.</p>
    {#if request.edit}<p class="text-muted">
        Canopy saves the source first. If you stop the render or it fails, your changes stay in the file.
      </p>{/if}
  </div>
  {#snippet footer()}
    <DialogActions>
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button variant="primary" onclick={submit} disabled={!valid || editor.busy}
        >{request.edit ? "Save and render" : "Render preview"}</Button
      >
    </DialogActions>
  {/snippet}
</Dialog>
