<script lang="ts">
  import { browser } from "$app/env";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import TaskDraft from "#lib/features/onboarding/TaskDraft.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { removeTemplate, savedTemplates, templatePrefix, type SavedTemplate } from "../saved-templates.ts";

  const gateway = useGatewayCapabilities();
  const scope = $derived(gateway?.verified && gateway.state === "ready" ? gateway.clientPreferencesScope : "");
  let version = $state(0);
  let selected = $state.raw<{ template: SavedTemplate; action: "use" | "delete"; scope: string }>();
  let open = $state(false);
  let failed = $state(false);

  const items = $derived.by(() => {
    void version;

    if (!browser || !scope) return [];

    try {
      return savedTemplates(scope);
    } catch {
      // When the browser blocks storage, the save dialog explains how to enable it.
      return [];
    }
  });

  function show(template: SavedTemplate, action: "use" | "delete") {
    selected = { template, action, scope };
    failed = false;
    open = true;
  }

  function remove() {
    if (!selected || selected.scope !== scope || selected.action !== "delete") return;

    try {
      removeTemplate(scope, selected.template);
      open = false;
      version++;
    } catch {
      failed = true;
    }
  }

  function refresh(event: StorageEvent) {
    if (!scope || (event.key && !event.key.startsWith(templatePrefix(scope)))) return;
    version++;

    if (!event.key || event.key === templatePrefix(scope) + selected?.template.id) open = false;
  }

  $effect.pre(() => {
    if (selected && selected.scope !== scope) {
      open = false;
      selected = undefined;
    }
  });
</script>

<svelte:window onstorage={refresh} />

{#if items.length}
  <section id="saved-templates" class="grid min-w-0 scroll-mt-5 gap-2" aria-labelledby="saved-templates-title">
    <div class="flex flex-wrap items-baseline gap-x-3">
      <h2 id="saved-templates-title" class="text-base/6 font-semibold">Saved templates</h2>
      <span class="text-sm/5 text-muted">On this device only</span>
    </div>
    <ul class="divide-y divide-divider">
      {#each items as item (item.id)}
        <li class="flex min-w-0 items-center gap-2 py-2">
          <span class="min-w-0 flex-1 text-base/6 wrap-anywhere sm:text-sm/6">{item.name}</span>
          <Button
            size="sm"
            aria-haspopup="dialog"
            aria-label={`Use template “${item.name}”`}
            onclick={() => show(item, "use")}
          >
            Use template
          </Button>
          <IconButton
            icon="trash"
            size="sm"
            label={`Delete template “${item.name}”`}
            tooltipText="Delete template"
            aria-haspopup="dialog"
            onclick={() => show(item, "delete")}
          />
        </li>
      {/each}
    </ul>
  </section>
{/if}

<Dialog
  bind:open
  title={selected?.action === "delete" ? "Delete template?" : (selected?.template.name ?? "Use template")}
  onexited={() => (selected = undefined)}
>
  {#if selected}
    {@const item = selected.template}
    <div class="grid min-w-0 gap-4">
      {#if selected.action === "delete"}
        <p>This permanently deletes “{item.name}” from this device. Existing drafts and threads stay in Canopy.</p>
        {#if failed}<Alert tone="error">Could not delete the template. Allow local storage, then try again.</Alert>{/if}
        <DialogActions>
          <Button data-autofocus onclick={() => (open = false)}>Cancel</Button>
          <Button variant="danger" onclick={remove}>Delete template</Button>
        </DialogActions>
      {:else}
        <div class="flex min-w-0 items-start gap-2">
          <p class="max-h-48 min-w-0 flex-1 overflow-y-auto text-base/6 wrap-anywhere whitespace-pre-wrap sm:text-sm/6">
            {item.message}
          </p>
          <CopyButton text={item.message} label="Copy message" />
        </div>
        <TaskDraft message={item.message} projectRequired={false} />
      {/if}
    </div>
  {/if}
</Dialog>
