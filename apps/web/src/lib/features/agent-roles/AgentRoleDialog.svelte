<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import type { ModelOption } from "#lib/features/models/catalog.ts";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import { registerUnsentWork } from "#lib/features/workers/unsent-work.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Fieldset from "#lib/shared/ui/Fieldset.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import DeleteRoleButton from "./DeleteRoleButton.svelte";
  import { saveAgentRole } from "./api.ts";
  import { PROJECT_AGENT_ROLE_SLUG } from "@canopy/domain/project-agent-role-slug";
  import { roleAgent, roleProviderValue, slugFrom } from "./roles.ts";
  import { rolePresetSummary } from "./role-models.ts";

  let {
    projectId,
    options,
    taken,
    onchange,
  }: {
    projectId: string;
    options: readonly ModelOption[];
    /** Slugs already used in the project. */
    taken: readonly string[];
    onchange: () => void;
  } = $props();

  const formId = $props.id();

  let open = $state(false);
  let busy = $state(false);
  let editing = $state.raw<ui.ProjectAgentRole>();
  let name = $state("");
  let slug = $state("");
  let slugEdited = $state(false);
  let description = $state("");
  let instructions = $state("");
  let mainAgent = $state(true);
  let subagent = $state(true);
  let agentMode = $state<"inherit" | "fixed">("inherit");
  let option = $state<ModelOption>();
  let effort = $state<string>();
  let nameError = $state<string>();
  let slugError = $state<string>();
  let descriptionError = $state<string>();
  let failure = $state<string>();
  let dirty = $state(false);

  $effect(() => registerUnsentWork(() => open && (dirty || busy)));

  // Keep an imported preset exactly as written until the user chooses another one.
  let agentTouched = $state(false);
  let modelId = $state("");

  const savedSummary = $derived(
    editing && !agentTouched && (editing.provider || editing.model || editing.effort)
      ? rolePresetSummary(editing, options)
      : undefined,
  );

  const policyLines = $derived.by(() => {
    const policy = editing?.agentToolPolicy;

    if (!policy) return [];

    return [
      policy.hasTools && `Allowed tools: ${policy.tools.join(", ") || "none"}`,
      policy.disallowedTools.length > 0 && `Not allowed: ${policy.disallowedTools.join(", ")}`,
      policy.skills.length > 0 && `Skills: ${policy.skills.join(", ")}`,
    ].filter((line): line is string => Boolean(line));
  });

  export function show(role?: ui.ProjectAgentRole) {
    editing = role;
    name = role?.name ?? "";
    slug = role?.slug ?? "";
    slugEdited = Boolean(role);
    description = role?.description ?? "";
    instructions = role?.instructions ?? "";
    mainAgent = role?.mainAgent ?? true;
    subagent = role?.subagent ?? true;
    agentMode = role?.provider || role?.model ? "fixed" : "inherit";
    const agent = role ? roleAgent(role, options) : undefined;
    option = agent?.kind === "option" && role?.model ? agent.option : undefined;
    modelId = role?.model ?? "";
    effort = agent?.kind === "option" ? agent.effort : undefined;
    agentTouched = false;
    nameError = slugError = descriptionError = failure = undefined;
    dirty = false;
    open = true;
  }

  function validate(): boolean {
    nameError = name.trim() ? undefined : "Enter a name.";
    descriptionError = description.trim() ? undefined : "Describe when to use this role.";

    slugError = editing
      ? undefined
      : !slug
        ? "Enter a role ID."
        : !PROJECT_AGENT_ROLE_SLUG.test(slug)
          ? "Use lower-case letters, digits and single hyphens."
          : taken.includes(slug)
            ? "This project already has a role with this ID."
            : undefined;

    if (
      !nameError &&
      !slugError &&
      !descriptionError &&
      agentMode === "fixed" &&
      agentTouched &&
      !(options.length ? option : modelId.trim())
    )
      failure = "Choose a model, or use the thread's model.";
    else failure = undefined;

    return !nameError && !slugError && !descriptionError && !failure;
  }

  function agentFields() {
    if (editing && !agentTouched) return { provider: editing.provider, model: editing.model, effort: editing.effort };

    if (agentMode === "inherit") return { provider: "", model: "", effort: "" };

    if (!options.length)
      return { provider: editing?.provider ?? "", model: modelId.trim(), effort: editing?.effort ?? "" };

    return option
      ? { provider: roleProviderValue(option), model: option.model, effort: effort ?? "" }
      : { provider: "", model: "", effort: "" };
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if (busy || !validate()) return;
    busy = true;

    try {
      await saveAgentRole(
        projectId,
        create(ui.ProjectAgentRoleSchema, {
          slug: editing?.slug ?? slug,
          name: name.trim(),
          description: description.trim(),
          instructions,
          mainAgent,
          subagent,
          revision: editing?.revision ?? "",
          ...(editing?.agentToolPolicy && { agentToolPolicy: editing.agentToolPolicy }),
          ...agentFields(),
        }),
      );

      dirty = false;
      open = false;
      onchange();
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 409) onchange();
      failure =
        cause instanceof HttpError && cause.status === 409
          ? editing
            ? "This role changed since you opened it. Reopen it and apply your changes again."
            : "This project already has a role with this ID. Choose another ID."
          : cause instanceof HttpError && cause.status < 500
            ? cause.message
            : "Could not save the role. Check your connection and try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open dismissible={!busy} size="lg" title={editing ? `Edit ${editing.name || editing.slug}` : "Add role"}>
  <form id={formId} class="grid gap-5" onsubmit={submit} oninput={() => (dirty = true)} autocomplete="off" novalidate>
    <fieldset class="grid min-w-0 gap-5" disabled={busy}>
      {#if editing?.launchError}<Alert tone="warning" title="This role cannot start">{editing.launchError}</Alert>{/if}
      <Field label="Name" error={nameError}>
        <Input
          name="agent-role-name"
          bind:value={name}
          maxlength={80}
          placeholder="Code reviewer"
          data-autofocus
          oninput={() => {
            nameError = undefined;
            if (!slugEdited) slug = slugFrom(name);
          }}
        />
      </Field>
      {#if !editing}
        <Field label="Role ID" description="Agents and @ mentions use this ID." error={slugError}>
          <Input
            name="agent-role-slug"
            bind:value={slug}
            maxlength={64}
            placeholder="code-reviewer"
            autocapitalize="off"
            spellcheck={false}
            class="font-mono"
            oninput={() => {
              slugEdited = true;
              slugError = undefined;
            }}
          />
        </Field>
      {/if}
      <Field
        label="When to use"
        description="The main agent reads this to decide when to delegate to the role."
        error={descriptionError}
      >
        <Textarea
          name="agent-role-description"
          bind:value={description}
          rows={2}
          placeholder="Reviews a finished change for bugs before it is merged."
          oninput={() => (descriptionError = undefined)}
        />
      </Field>
      <Field label="Instructions" description="What an agent in this role follows. Markdown." optional>
        <Textarea name="agent-role-instructions" bind:value={instructions} rows={10} class="font-mono" />
      </Field>
      {#if policyLines.length > 0}
        <div class="grid gap-1">
          <p class="text-base/6 font-medium sm:text-sm/6">Tool limits</p>
          {#each policyLines as line (line)}<p class="text-base/6 wrap-anywhere text-muted sm:text-sm/6">
              {line}
            </p>{/each}
        </div>
      {/if}
      <Field label="Model">
        <div class="grid justify-items-start gap-3">
          <SegmentedChoice
            label="Model"
            bind:value={
              () => agentMode,
              (next) => {
                agentMode = next === "fixed" ? "fixed" : "inherit";
                agentTouched = true;
                dirty = true;
                failure = undefined;
              }
            }
            options={[
              { value: "inherit", label: "Thread's model" },
              { value: "fixed", label: "Choose a model" },
            ]}
          />
          {#if agentMode === "fixed"}
            {#if options.length > 0}
              <ModelControls
                {options}
                bind:option={
                  () => option,
                  (next) => {
                    option = next;
                    agentTouched = true;
                    dirty = true;
                    failure = undefined;
                  }
                }
                bind:effort={
                  () => effort,
                  (next) => {
                    effort = next;
                    agentTouched = true;
                    dirty = true;
                  }
                }
                allowCustom={false}
              />
            {:else}
              <Field label="Model ID" description="Enter the model ID your provider uses.">
                <Input
                  name="agent-role-model"
                  bind:value={modelId}
                  oninput={() => {
                    agentTouched = true;
                    failure = undefined;
                  }}
                />
              </Field>
            {/if}
            {#if savedSummary && !option}<p class="text-base/6 sm:text-sm/6">{savedSummary}</p>{/if}
          {:else if savedSummary}<p class="text-base/6 text-muted sm:text-sm/6">{savedSummary}</p>{/if}
        </div>
      </Field>
      <Fieldset legend="Use in">
        <Checkbox
          name="agent-role-main"
          bind:checked={mainAgent}
          label="New threads"
          description="Offer it in the role picker of a new thread."
        />
        <Checkbox
          name="agent-role-subagent"
          bind:checked={subagent}
          label="Subagents"
          description="The main agent can delegate to it, and you can mention it with @."
        />
      </Fieldset>
    </fieldset>
    {#if failure}<Alert tone="error">{failure}</Alert>{/if}
  </form>
  {#snippet footer()}
    <DialogActions>
      {#if editing}
        <DeleteRoleButton
          {projectId}
          role={editing}
          disabled={busy}
          onconflict={onchange}
          ondeleted={() => {
            open = false;
            dirty = false;
            onchange();
          }}
        />
      {/if}
      <Button disabled={busy} onclick={() => (open = false)}>Cancel</Button>
      <Button form={formId} type="submit" variant="primary" loading={busy}>
        {editing ? "Save role" : "Add role"}
      </Button>
    </DialogActions>
  {/snippet}
</Dialog>
