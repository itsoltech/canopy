import { PermissionMode } from "@canopy/contracts";
import type { ScheduleHistory } from "../../settings/SchedulePattern";
import { fields, fieldsFor, operators, threadTargets } from "@canopy/domain/automation-choices";
import { isTrigger, type Condition, type Step, type Trigger } from "@canopy/domain/automations";
import { Alert, Field, Notice } from "../../../ui/components";
import { permissionLabel } from "../../threads/permissions";
import { ChoiceField } from "./ChoiceField";
import { CreateFields } from "./CreateFields";
import { TemplateField } from "./TemplateField";
import { ThreadField } from "./ThreadField";
import { TriggerFields } from "./TriggerFields";

interface Props {
  schedule: ScheduleHistory;
  step: Step;
  trigger: Trigger;
  onChange: (step: Step) => void;
}

export function StepFields({ step, trigger, onChange, schedule }: Props) {
  if (isTrigger(step)) return <TriggerFields step={step} onChange={onChange} history={schedule} />;

  if (step.kind === "condition") return <ConditionFields step={step} trigger={trigger} onChange={onChange} />;

  if (step.kind === "create") return <CreateFields step={step} trigger={trigger} onChange={onChange} />;

  const targets = threadTargets(trigger);
  const target = step.threadId.startsWith("$") ? step.threadId : "";
  const changeThread = (threadId: string) => onChange({ ...step, threadId });

  return (
    <>
      <ChoiceField
        label="Target"
        options={targets}
        value={target}
        placeholder="Choose a target"
        onChange={changeThread}
      />
      {!target ? (
        <ThreadField archived={step.kind === "restore"} value={step.threadId} onChange={changeThread} />
      ) : !targets.some(({ value }) => value === target) ? (
        <Alert tone="warning">
          This trigger can’t use the selected target. Choose another target or change the trigger.
        </Alert>
      ) : target === "$linked" ? (
        <Notice>
          Canopy looks for a thread that a workflow created in the same project. The run stops unless exactly 1 thread
          matches.
        </Notice>
      ) : target === "$created" ? (
        <Notice>Each path to this action needs a “Create thread” step.</Notice>
      ) : null}
      {step.kind === "rename" && (
        <TemplateField
          title
          required
          trigger={trigger}
          value={step.title}
          onChange={(title) => onChange({ ...step, title })}
        />
      )}
      {step.kind === "message" && (
        <>
          <TemplateField trigger={trigger} value={step.prompt} onChange={(prompt) => onChange({ ...step, prompt })} />
          <Notice>Canopy queues this message with “{permissionLabel(PermissionMode.ASK)}” permissions.</Notice>
        </>
      )}
      {step.kind === "archive" && (
        <Alert tone="warning">
          Canopy archives this thread and its side threads. Running turns stop. Canopy cancels their schedules. Worktree
          cleanup can discard local files. Check your cleanup settings first.
        </Alert>
      )}
    </>
  );
}

function ConditionFields({ step, trigger, onChange }: Omit<Props, "schedule"> & { step: Condition }) {
  const options = fieldsFor(trigger);

  const unavailable = fields.find(
    (field) => field.value === step.field && !options.some((o) => o.value === field.value),
  );

  return (
    <>
      <ChoiceField
        label="Field"
        options={unavailable ? [...options, { ...unavailable, disabled: true }] : options}
        value={step.field}
        onChange={(field) => onChange({ ...step, field })}
      />
      <ChoiceField
        label="Operator"
        options={operators}
        value={step.operator}
        onChange={(operator) => onChange({ ...step, operator })}
      />
      {step.operator !== "empty" && step.operator !== "notEmpty" && (
        <>
          <Field
            label="Value"
            value={step.value}
            maxLength={256}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(value) => onChange({ ...step, value })}
          />
          <Notice>{valueHint(step, trigger)}</Notice>
        </>
      )}
      {unavailable && (
        <Alert tone="warning">This trigger leaves the field empty. Choose another field or change the trigger.</Alert>
      )}
    </>
  );
}

function valueHint({ field, operator }: Condition, trigger: Trigger) {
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
