<script lang="ts">
  import { tick } from "svelte";
  import { documentTarget } from "@canopy/domain/autoresearch";
  import { itemTargetLabel, removeItemTarget, setItemTarget } from "@canopy/ui/autoresearch-plans";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Input from "#lib/shared/ui/Input.svelte";

  let { instructions = $bindable() }: { instructions: string } = $props();

  const target = $derived(documentTarget({ mode: "sources", instructions }));
  let open = $state(false);
  let count = $state("");
  let percent = $state("");
  let attempted = $state(false);
  let fields = $state<HTMLDivElement>();
  const change = $derived(setItemTarget(instructions, count, percent));
  const issue = $derived(attempted && "error" in change ? change : undefined);

  function edit() {
    count = target ? String(target.count) : "";
    percent = target?.percent ? String(target.percent) : "";
    attempted = false;
    open = true;
  }

  async function save() {
    attempted = true;

    if ("error" in change) {
      await tick();
      fields?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();

      return;
    }

    instructions = change.instructions;
    open = false;
  }
</script>

<Button
  size="sm"
  variant="ghost"
  class="max-w-full"
  onclick={edit}
  aria-label={target ? "Edit item target · " + itemTargetLabel(target) : "Set item target"}
>
  <Icon name="flag" class="@max-xs:hidden" />
  <span class="min-w-0 whitespace-normal">{target ? itemTargetLabel(target) : "Set item target"}</span>
</Button>

<Dialog
  title={target ? "Edit item target" : "Set item target"}
  bind:open
  description="Set how many distinct items you need and what percentage must pass review."
>
  <div class="grid grid-cols-1 gap-4">
    <div bind:this={fields} class="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
      <Field label="Minimum unique items" error={issue?.field === "items" ? issue.error : undefined}>
        <Input data-autofocus name="items" inputmode="numeric" placeholder="100" bind:value={count} />
      </Field>
      <Field label="Pass rate (%)" optional error={issue?.field === "passRate" ? issue.error : undefined}>
        <Input name="passRate" inputmode="numeric" placeholder="90" bind:value={percent} />
      </Field>
    </div>
    <FieldError message={issue?.field === "instructions" ? issue.error : undefined} />
    <p class="text-sm/5 text-muted">Canopy saves the target in the first line of your research instructions.</p>
  </div>
  {#snippet footer()}
    <DialogActions>
      {#if target}
        <Button
          variant="ghost"
          class="sm:mr-auto"
          onclick={() => {
            instructions = removeItemTarget(instructions);
            open = false;
          }}>Remove target</Button
        >
      {/if}
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button variant="primary" onclick={save}>{target ? "Save target" : "Set item target"}</Button>
    </DialogActions>
  {/snippet}
</Dialog>
