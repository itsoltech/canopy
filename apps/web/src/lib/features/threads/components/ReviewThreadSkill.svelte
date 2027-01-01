<script lang="ts">
  import { goto } from "$app/navigation";
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { EnvironmentState } from "#lib/features/agent-environment/environment-state.svelte.ts";
  import { SkillsState } from "#lib/features/agent-environment/skills-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { skillDocument, skillFields } from "../thread-skill.ts";

  let { answer, class: className }: { answer: string; class?: ClassValue } = $props();

  const environment = new EnvironmentState();
  const skills = new SkillsState(environment);
  let open = $state(false);
  let name = $state("");
  let description = $state("");
  let instructions = $state("");
  const invalid = $derived(Boolean(name) && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name));
  const ready = $derived(!invalid && name && description.trim() && instructions.trim());

  function review() {
    ({ name, description, instructions } = skillFields(answer));
    environment.error = "";
    open = true;
  }

  async function save() {
    if (environment.busy || !ready || !environment.loaded || environment.library.snapshot.error) return;

    // Always create an unassigned skill. The upload editor normally defaults to every computer.
    const draft = skills.edit();
    draft.name = name;
    draft.selector = create(ui.EnvironmentSelectorSchema);
    draft.harnesses = [];
    skills.files = [skillDocument(name, description, instructions)];
    await skills.save(() => {
      open = false;
      toast("Saved to the skill library", { action: { label: "Open Skills", run: () => void goto("/skills") } });
    });
  }
</script>

<Button size="sm" variant="ghost" icon="sparkles" class={className} onclick={review}>Review skill</Button>

<Dialog
  bind:open
  title="Review skill"
  size="lg"
  dismissible={!environment.busy}
  description="Remove private details before saving. Linked computers share the library. You can install the skill later."
>
  {@const library = environment.library.snapshot}
  <div class="grid gap-4">
    <fieldset class="grid min-w-0 gap-4" disabled={environment.busy}>
      <Field
        label="Skill name"
        error={invalid ? "Use lowercase letters, numbers and single hyphens between words." : undefined}
      >
        <Input bind:value={name} maxlength={64} placeholder="check-invoices" autocapitalize="off" spellcheck={false} />
      </Field>
      <Field label="When to use it">
        <Textarea bind:value={description} maxlength={1024} rows={2} />
      </Field>
      <Field label="Instructions">
        <Textarea bind:value={instructions} rows={5} />
      </Field>
    </fieldset>
    {#if library.error}
      <Alert tone="error">
        Couldn’t load the skill library. Try again.
        {#snippet actions()}<Button loading={library.loading} onclick={() => void environment.refresh()}>Retry</Button
          >{/snippet}
      </Alert>
    {:else if environment.error}
      <Alert tone="error">
        Couldn’t confirm the save. Check the library before retrying.
        <Disclosure>
          {#snippet summary()}Show details{/snippet}
          <p class="wrap-anywhere">{environment.error}</p>
        </Disclosure>
      </Alert>
    {:else if !library.loaded}
      <p role="status" class="text-sm/6 text-muted">Loading the skill library…</p>
    {/if}
    <DialogActions>
      <Button disabled={environment.busy} onclick={() => (open = false)}>Cancel</Button>
      <Button
        variant="primary"
        loading={environment.busy}
        disabled={!library.loaded || !!library.error || !ready}
        onclick={save}>Save to library</Button
      >
    </DialogActions>
  </div>
</Dialog>
