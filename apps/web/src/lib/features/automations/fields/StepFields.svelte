<script lang="ts">
  import { isTrigger, type Step, type Trigger, type Condition } from "@canopy/domain/automations";
  import type { ClassValue } from "svelte/elements";
  import { permissionLabel } from "#lib/features/threads/labels.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import ChoiceField from "./ChoiceField.svelte";
  import CreateFields from "./CreateFields.svelte";
  import TemplateField from "./TemplateField.svelte";
  import ThreadField from "./ThreadField.svelte";
  import TriggerFields from "./TriggerFields.svelte";
  import { fields, fieldsFor, operators, threadTargets } from "@canopy/domain/automation-choices";

  let {
    step,
    onchange,
    trigger,
    class: className,
  }: {
    step: Step;
    onchange: (next: Step) => void;
    trigger: Trigger;
    class?: ClassValue;
  } = $props();

  const variables = $derived(fieldsFor(trigger));
  const targets = $derived(threadTargets(trigger));

  function valueHint({ field, operator }: Condition) {
    if (operator === "oneOf" || operator === "notOneOf")
      return "Separate values with commas. Matches ignore letter case.";

    if (field === "event") {
      if (trigger.kind === "cron") return "Use “cron” for scheduled runs or “manual” for manual runs.";

      return `This trigger sends “${trigger.kind === "manual" ? "manual" : trigger.event}”.`;
    }

    if (trigger.kind === "issue" && field === "provider") return `This tracker sends “${trigger.provider}”.`;

    if (trigger.kind === "issue" && field === "state") return "Use “open”, “closed” or “unknown”.";

    if (trigger.kind === "thread") {
      if (field === "provider") return "This trigger sends “canopy”.";

      if (field === "status")
        return `This trigger sends “${trigger.event === "approvalRequested" ? "pending" : trigger.event}”.`;

      if (field === "state") return "Use the current thread state, such as “idle” or “running”.";
    }

    if (trigger.kind === "pull") {
      if (field === "provider") return "This trigger sends “github”.";

      if (field === "state" || field === "status") return "Use “open”, “draft”, “closed” or “merged”.";

      if (field === "branch") return "Direct GitHub connections include the branch name.";

      if (field === "checks") return "Examples include “success”, “failure” and “pending”.";

      if (field === "review") return "Examples include “approved” and “changes_requested”.";
    }

    return "Matches ignore letter case.";
  }
</script>

<div class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  {#if isTrigger(step)}
    <TriggerFields {step} {onchange} />
  {:else if step.kind === "condition"}
    {@const condition = step}
    {@const unavailable = fields.find(
      (field) => field.value === condition.field && !variables.some(({ value }) => value === field.value),
    )}
    <ChoiceField
      label="Field"
      options={unavailable ? [...variables, { ...unavailable, disabled: true }] : variables}
      value={condition.field}
      onchange={(field) => onchange({ ...condition, field })}
    />
    <ChoiceField
      label="Operator"
      options={operators}
      value={condition.operator}
      onchange={(operator) => onchange({ ...condition, operator })}
    />
    {#if condition.operator !== "empty" && condition.operator !== "notEmpty"}
      <Field label="Value" description={valueHint(condition)}>
        <Input
          value={condition.value}
          maxlength={256}
          oninput={(event) => onchange({ ...condition, value: event.currentTarget.value })}
        />
      </Field>
    {/if}
    {#if unavailable}
      <Alert tone="warning">This trigger leaves the field empty. Choose another field or change the trigger.</Alert>
    {/if}
  {:else if step.kind === "create"}
    <CreateFields {step} {trigger} {onchange} />
  {:else}
    {@const action = step}
    {@const target = action.threadId.startsWith("$") ? action.threadId : ""}
    <ChoiceField
      label="Target"
      options={targets}
      value={target}
      placeholder="Choose a target"
      onchange={(threadId) => onchange({ ...action, threadId })}
    />
    {#if !target}
      <ThreadField
        kind={action.kind}
        value={action.threadId}
        onchange={(threadId) => onchange({ ...action, threadId })}
      />
    {:else if !targets.some(({ value }) => value === target)}
      <Alert tone="warning"
        >This trigger can’t use the selected target. Choose another target or change the trigger.</Alert
      >
    {:else if target === "$linked"}
      <p class="text-sm/5 text-pretty text-muted">
        Canopy looks for a thread that a workflow created in the same project. The run stops unless exactly 1 thread
        matches.
      </p>
    {:else if target === "$created"}
      <p class="text-sm/5 text-pretty text-muted">Each path to this action needs a “Create thread” step.</p>
    {/if}
    {#if action.kind === "rename"}
      <TemplateField
        {trigger}
        title
        required
        value={action.title}
        onchange={(title) => onchange({ ...action, title })}
      />
    {:else if action.kind === "message"}
      <TemplateField {trigger} value={action.prompt} onchange={(prompt) => onchange({ ...action, prompt })} />
      <p class="text-sm/5 text-muted">Canopy queues this message with “{permissionLabel("ASK")}” permissions.</p>
    {:else if action.kind === "archive"}
      <Alert tone="warning"
        >Canopy archives this thread and its side threads. Running turns stop. Canopy cancels their schedules. Worktree
        cleanup can discard local files. Check your cleanup settings first.</Alert
      >
    {/if}
  {/if}
</div>
