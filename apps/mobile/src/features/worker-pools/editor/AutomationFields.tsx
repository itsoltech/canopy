import { useState } from "react";
import type { ui } from "@canopy/contracts";
import {
  automationForSave,
  automationOn,
  botChoices,
  capError,
  cost,
  fullRun,
  newAutomation,
  requiresCap,
} from "@canopy/domain/pool-editor";
import { ProjectScope, ProjectGitAccess } from "./PoolProjects";
import { Alert, Button, Field, Notice } from "../../../ui/components";
import { PickerSheet } from "../../../ui/Picker";
import {
  SettingChoice,
  SettingOptions,
  SettingSelectRow,
  SettingsGroup,
  SettingsRow,
  SettingToggle,
} from "../../settings/SettingsGroup";
import { PoolNumber } from "./PoolField";

interface ReviewProps {
  pool: ui.WorkerPool;
  bots: ui.PoolBot[];
}

export interface PolicyEditorProps extends ReviewProps {
  update: (change: (draft: ui.WorkerPoolPolicy) => void) => void;
  editing: boolean;
  canClone: boolean;
}

function botNames(bots: ui.PoolBot[], ids: string[]) {
  const names = new Map(botChoices(bots).map(({ id, name }) => [id, name]));

  // Missing bots must stay visible so the owner can remove them.
  for (const id of ids) if (!names.has(id)) names.set(id, "Unavailable · " + id);

  return names;
}

function summary({ pool, bots }: ReviewProps) {
  if (!pool.allowAutomation) return "Off";

  const automation = automationForSave(pool.policy?.automation, true);

  if (!automation)
    return "Bots ask unless they have Full access. Agents can start workers without asking.\nCopy the current commit · No cost limit per task";

  if (!automationOn(automation)) return "Off for bots and agents";

  const names = botNames(bots, automation.botIds);

  const scope = automation.allBots
    ? "All current and future bots"
    : automation.botIds.map((id) => names.get(id)).join(", ");

  const approval = automation.botApproval === "ask" ? "Ask every time" : "Allow automatically";

  const source =
    automation.source === "ssh" ? "Clone via SSH · " + automation.branches.join(", ") : "Copy the current commit";

  return [
    automation.botApproval === "off" ? "Bots off" : `${scope || "No bots selected"} · ${approval}`,
    automation.allowAgents ? "Agents can start workers without asking." : "Agents off",
    source,
    !automation.maxTaskUsd
      ? "No cost limit per task"
      : pool.hourlyUsd
        ? cost(automation.maxTaskUsd) + " per task"
        : `Task limit inactive (${cost(automation.maxTaskUsd)})`,
  ].join("\n");
}

export function AutomationReview(props: ReviewProps) {
  return <SettingsRow title="Automation" description={summary(props)} />;
}

function BotPicker({ bots, selected, update }: Pick<PolicyEditorProps, "bots" | "update"> & { selected: string[] }) {
  const [open, setOpen] = useState(false);
  const names = botNames(bots, selected);
  const options = [...names].map(([value, label]) => ({ value, label, wrapLabel: true }));

  if (!options.length)
    return <SettingsRow title="No bots yet" description="Add a bot in Bots or allow all future bots." />;

  function toggle(id: string) {
    update(({ automation }) => {
      if (!automation) return;
      const ids = automation.botIds;

      automation.botIds = ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
    });
  }

  return (
    <SettingSelectRow
      compact
      title="Bots that can use this pool"
      value={selected.length ? selected.map((id) => names.get(id)).join(", ") : "Choose bots"}
      description={names.size > bots.length ? "Remove unavailable bots before saving." : undefined}
      expanded={open}
      onPress={() => setOpen(true)}
    >
      <PickerSheet
        title="Bots that can use this pool"
        visible={open}
        selected={selected}
        search={options.length > 6 ? "Find a bot" : undefined}
        note={options.length > 6 ? `${selected.length.toLocaleString()} selected` : undefined}
        sections={[{ options }]}
        onSelect={toggle}
        onClose={() => setOpen(false)}
      />
    </SettingSelectRow>
  );
}

interface AutomationProps {
  automation: ui.PoolAutomation;
  change: (patch: Partial<ui.PoolAutomation>) => void;
}

function ProjectSource({
  automation,
  change,
  pool,
  canClone,
}: AutomationProps & Pick<PolicyEditorProps, "pool" | "canClone">) {
  const ssh = automation.source === "ssh";

  return (
    <>
      <SettingsGroup title="Project source">
        <SettingOptions
          title="Transfer method"
          value={automation.source}
          options={[
            { value: "copy", label: "Copy workspace" },
            { value: "ssh", label: "Clone via SSH" },
          ]}
          description={
            ssh
              ? "Set up SSH for each project before starting a worker."
              : "Canopy copies the current commit from an online worker and leaves out local edits."
          }
          onChange={(source) => change({ source })}
        />
        {ssh &&
          (canClone ? (
            <ProjectGitAccess pool={pool} />
          ) : (
            <Notice>Update the gateway to manage project SSH settings.</Notice>
          ))}
        {ssh && (
          <SettingsRow title="Allowed branches" description="Enter up to 64 exact branch names, one per line.">
            <Field
              label="Allowed branches"
              hideLabel
              multiline
              submitBehavior="newline"
              returnKeyType="default"
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              placeholder={"main\nrelease/stable"}
              value={automation.branches.join("\n")}
              onChangeText={(text) => change({ branches: text.split("\n") })}
            />
            <Notice>
              If a request omits the branch, Canopy uses the project’s saved branch only if you list it here.
            </Notice>
          </SettingsRow>
        )}
      </SettingsGroup>
      {ssh ? (
        <Alert tone="warning">
          Canopy clones the project’s saved SSH repository without local edits. Workers receive all tracked files,
          including secrets. Allow only branches you trust.
        </Alert>
      ) : (
        <Notice>The commit can include secrets. Share it only with workers you trust.</Notice>
      )}
    </>
  );
}

function TaskBudget({ pool, automation, change }: AutomationProps & { pool: ui.WorkerPool }) {
  const monthly = pool.policy?.monthlyUsd;

  const hint = requiresCap(automation, pool)
    ? "Set a limit for requests that can start workers without approval."
    : "Enter 0 for no limit.";

  return (
    <>
      <SettingsGroup title="Task budget">
        <PoolNumber
          title="Maximum estimated cost per task (USD)"
          description={capError(automation, pool) ?? hint}
          decimal
          value={automation.maxTaskUsd}
          onChange={(maxTaskUsd) => change({ maxTaskUsd })}
        />
        {pool.hourlyUsd > 0 && (
          <SettingsRow
            title={`${cost(fullRun(pool))} per ${pool.ttlMinutes.toLocaleString()} min`}
            description={monthly ? cost(monthly) + " shared monthly budget" : "No monthly limit"}
          />
        )}
      </SettingsGroup>
      <Notice>
        {pool.hourlyUsd > 0
          ? "Each start or resume needs enough budget for a full run. Earlier runs count toward the task limit."
          : "Without an hourly rate, Canopy can’t enforce cost limits. Set a rate for this pool."}
      </Notice>
    </>
  );
}

export function AutomationFields({ pool, bots, update, canClone }: PolicyEditorProps) {
  const automation = pool.policy?.automation;

  if (!pool.policy || !pool.allowAutomation) return null;

  if (!automation)
    return (
      <>
        <SettingsGroup>
          <ProjectScope pool={pool} />
          <AutomationReview pool={pool} bots={bots} />
        </SettingsGroup>
        <Button
          title="Customize automation"
          multiline
          onPress={() =>
            update((draft) => {
              draft.automation = { ...newAutomation(), allBots: true, allowAgents: true };
            })
          }
        />
      </>
    );

  function change(patch: Partial<ui.PoolAutomation>) {
    update((draft) => {
      if (draft.automation) Object.assign(draft.automation, patch);
    });
  }

  return (
    <>
      <SettingsGroup title="Access">
        <ProjectScope pool={pool} />
        <SettingToggle
          title="Allow agent requests"
          description="Agents with project access can start workers from your main threads without asking you."
          value={automation.allowAgents}
          onChange={(allowAgents) => change({ allowAgents })}
        />
      </SettingsGroup>
      <SettingsGroup title="Bots">
        <SettingChoice
          compact
          title="Bot requests"
          value={automation.botApproval}
          options={[
            { value: "off", label: "Off" },
            { value: "ask", label: "Ask every time" },
            { value: "automatic", label: "Allow automatically" },
          ]}
          description={
            automation.botApproval === "ask"
              ? "This includes bots with Full access."
              : automation.botApproval === "automatic"
                ? "Canopy skips only the approval for this pool."
                : "Bots can’t request workers from this pool."
          }
          onChange={(botApproval) => change({ botApproval })}
        />
        {automation.botApproval !== "off" && (
          <>
            <SettingToggle
              title="Allow all current and future bots"
              description="Bots need project access to act on your private requests or scheduled routines."
              value={automation.allBots}
              onChange={(allBots) => change({ allBots })}
            />
            {!automation.allBots && <BotPicker bots={bots} selected={automation.botIds} update={update} />}
          </>
        )}
      </SettingsGroup>
      {automationOn(automation) && (
        <>
          <ProjectSource automation={automation} change={change} pool={pool} canClone={canClone} />
          <TaskBudget pool={pool} automation={automation} change={change} />
        </>
      )}
    </>
  );
}
