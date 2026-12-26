<script lang="ts">
  import type { ResearchConfig, ResearchTemplate } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import { queries } from "#lib/shared/queries.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import { rejection, type ResearchApi } from "./api.ts";
  import type { RunSetup } from "./setup.svelte.ts";

  let {
    api,
    setup,
    use,
    close,
    class: className,
  }: {
    api: ResearchApi;
    setup: RunSetup;
    use: (config: ResearchConfig) => void;
    close: () => void;
    class?: ClassValue;
  } = $props();

  let open = $state(true);
  let name = $state("");
  let error = $state("");
  let saved = $state("");
  let busy = $state(false);
  let confirming = $state(false);
  let selected = $state.raw<ResearchTemplate>();
  const templates = $derived(api.templates.snapshot);
  let attempt: { id: string; name: string; config: ResearchConfig } | undefined;

  function remove(template: ResearchTemplate) {
    selected = template;
    error = "";
    saved = "";
    confirming = true;
  }

  async function change(deleting?: ResearchTemplate) {
    if (busy) return;
    busy = true;
    saved = "";
    error = "";

    try {
      if (deleting) {
        await api.plans.remove(deleting.id);
        confirming = false;
      } else {
        const config = setup.draft.config;

        if (!config || !name.trim()) {
          error = setup.draft.issue || "Complete the setup before saving a template.";

          return;
        }

        if (attempt?.name !== name.trim() || attempt.config !== config)
          attempt = { id: crypto.randomUUID(), name: name.trim(), config };
        await api.plans.save(attempt.id, attempt.name, attempt.config);
        saved = attempt.name;
        attempt = undefined;
        name = "";
      }
    } catch (cause) {
      error =
        (cause instanceof Error && rejection(cause)) ||
        "Could not confirm the change. Check the template list and retry.";
    } finally {
      busy = false;
      queries.invalidate(api.templates.key);
    }
  }
</script>

<Dialog title="Run templates" bind:open onexited={close} dismissible={!busy} stickyHeader class={className}>
  <div class="grid min-w-0 grid-cols-1 gap-4 text-base/6 wrap-anywhere sm:text-sm/6">
    {#if setup.draft.config}
      <div class="grid min-w-0 grid-cols-1 gap-2">
        <Field label="Save this setup as a template">
          <Input name="templateName" placeholder="Query latency" maxlength={120} disabled={busy} bind:value={name} />
        </Field>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" disabled={busy || !name.trim()} loading={busy && !confirming} onclick={() => change()}
            >Save template</Button
          >
          {#if saved}<p role="status" class="text-sm/5 text-muted">Saved “{saved}”</p>{/if}
        </div>
      </div>
    {:else if setup.draft.issue}
      <Alert tone="error">{setup.draft.issue}</Alert>
    {/if}
    {#if error && !confirming}<Alert tone="error">{error}</Alert>{/if}
    {#if templates.error}
      <Alert tone="error"
        >Could not load templates. Check the connection and retry.
        <Button size="sm" onclick={() => queries.invalidate(api.templates.key)}>Retry</Button>
      </Alert>
    {:else if !templates.loaded}
      <p role="status" class="text-muted">Loading templates…</p>
    {/if}
    {#if templates.data?.length}
      <div>
        <p class="text-sm/5 text-muted">Using a template replaces the current setup and planning messages here.</p>
        <ul role="list" class="divide-y divide-divider">
          {#each templates.data as template (template.id)}
            {@const config = template.config}
            <li class="flex min-w-0 flex-wrap items-center gap-3 py-3">
              <div class="min-w-0 flex-1 basis-44">
                <p class="font-medium">{template.name}</p>
                <p class="line-clamp-2 text-sm/5 text-muted">{config.question}</p>
                <p class="text-sm/5 text-muted">
                  {[
                    config.scenarioPath !== undefined
                      ? "Scenario file"
                      : config.mode === "measure"
                        ? "Experiment"
                        : "Web sources",
                    setup.overview.project(config.projectId)?.name,
                    config.model,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div class="flex items-center gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onclick={() => {
                    use(config);
                    open = false;
                  }}>Use template</Button
                >
                <IconButton
                  size="sm"
                  icon="trash"
                  disabled={busy}
                  label={`Delete “${template.name}”`}
                  onclick={() => remove(template)}
                />
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {:else if templates.loaded && !templates.error}
      <div>
        <h3 class="font-medium">No templates yet</h3>
        <p class="text-muted">
          {setup.selected
            ? "Save a setup here to use it again."
            : "Choose a project, worker and model to save your setup here."}
        </p>
      </div>
    {/if}
  </div>
</Dialog>
<Dialog title="Delete template?" bind:open={confirming} dismissible={!busy}>
  <p class="wrap-anywhere">This permanently deletes “{selected?.name}”. Existing runs stay available.</p>
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#snippet footer()}
    <DialogActions>
      <Button data-autofocus disabled={busy} onclick={() => (confirming = false)}>Cancel</Button>
      <Button variant="danger" loading={busy} onclick={() => selected && change(selected)}>Delete template</Button>
    </DialogActions>
  {/snippet}
</Dialog>
