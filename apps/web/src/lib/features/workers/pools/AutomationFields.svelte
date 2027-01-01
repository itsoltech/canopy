<script lang="ts">
  import { botChoices, capError, automationOn, fullRun, newAutomation, requiresCap } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import AccessList from "./AccessList.svelte";
  import AutomationSummary from "./AutomationSummary.svelte";
  import BudgetNotice from "./BudgetNotice.svelte";
  import ProjectGitButton from "./ProjectGitButton.svelte";
  import { cost } from "./pools.ts";

  let {
    pool,
    policy = $bindable(),
    bots,
    allProjects,
    class: className,
  }: {
    pool: ui.WorkerPool;
    policy: ui.WorkerPoolPolicy;
    bots: ui.PoolBot[];
    allProjects: boolean;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const automation = $derived(policy.automation);
  const choices = $derived(botChoices(bots));

  const projects = $derived(
    allProjects
      ? "All current and future projects"
      : pool.projectIds.map((id) => overview.project(id)?.name ?? id).join(", "),
  );

  function customize() {
    policy.automation = { ...newAutomation(), allBots: true, allowAgents: true };
  }
</script>

<div class={["grid min-w-0 grid-cols-1 gap-4 text-base/6 wrap-anywhere sm:text-sm/6", className]}>
  {#if !automation}
    <p class="text-sm/5 text-muted">Projects · {projects}</p>
    <AutomationSummary {automation} {bots} hourlyUsd={pool.hourlyUsd} />
    <div><Button size="sm" onclick={customize}>Customize automation</Button></div>
  {:else}
    <section class="grid min-w-0 grid-cols-1 gap-3">
      <div>
        <h4 class="font-semibold">Who can start workers</h4>
        <p class="text-sm/5 text-muted">Projects · {projects}</p>
      </div>
      <div class="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2 sm:grid-rows-[auto_1fr]">
        <Field
          label="Bot requests"
          description={automation.botApproval === "ask"
            ? "Canopy asks every time, even for bots with Full access."
            : automation.botApproval === "automatic"
              ? "Canopy skips approval only for this pool."
              : "Bots can’t request workers from this pool."}
        >
          <Select
            name="botApproval"
            bind:value={automation.botApproval}
            options={[
              { value: "off", label: "Off" },
              { value: "ask", label: "Ask every time" },
              { value: "automatic", label: "Allow automatically" },
            ]}
          />
        </Field>
        {#if automation.botApproval !== "off"}
          <div in:swap class="grid min-w-0 grid-cols-1 gap-2 sm:col-start-2 sm:row-span-2 sm:row-start-1">
            <AccessList kind="bot" {choices} bind:selected={automation.botIds} bind:all={automation.allBots} />
            <p class="text-sm/5 text-pretty text-muted">
              Bots need project access and a private request or scheduled routine.
            </p>
          </div>
        {/if}
        <Checkbox
          class={automation.botApproval === "off" ? "sm:col-span-full" : "sm:col-start-1"}
          name="allowAgents"
          label="Allow agent requests"
          description="Agents with project access can start workers from main threads without asking you."
          bind:checked={automation.allowAgents}
        />
      </div>
    </section>
    {#if automationOn(automation)}
      <section in:swap class="grid min-w-0 grid-cols-1 gap-3 border-t border-divider pt-4">
        <h4 class="font-semibold">What workers receive</h4>
        <div class="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <div class={["grid min-w-0 grid-cols-1 gap-2", automation.source !== "ssh" && "sm:col-span-full"]}>
            <Field
              label="Project source"
              description={automation.source === "ssh"
                ? "Canopy saves each project’s SSH settings separately for use across pools."
                : "Canopy copies the current commit from an online worker."}
            >
              <Select
                name="automationSource"
                bind:value={automation.source}
                options={[
                  { value: "copy", label: "Copy workspace" },
                  { value: "ssh", label: "Clone via SSH" },
                ]}
              />
            </Field>
            {#if automation.source === "ssh"}
              <ProjectGitButton class="justify-self-start" projectIds={allProjects ? [] : pool.projectIds} />
            {/if}
          </div>
          {#if automation.source === "ssh"}
            <div class="grid min-w-0 grid-cols-1 gap-2" in:swap>
              <Field label="Allowed branches" description="Enter up to 64 exact names, one per line.">
                <Textarea
                  name="branches"
                  rows={3}
                  autocapitalize="off"
                  spellcheck={false}
                  placeholder={"main\nrelease/stable"}
                  bind:value={
                    () => automation.branches.join("\n"), (value: string) => (automation.branches = value.split("\n"))
                  }
                />
              </Field>
              <p class="text-sm/5 text-pretty text-muted">
                List the project’s saved branch to allow requests without a branch name.
              </p>
            </div>
          {/if}
        </div>
        <Alert tone="warning">
          Workers receive committed files, including secrets. Canopy excludes local edits.
          {automation.source === "ssh" ? "Allow only trusted branches." : "Use only workers you trust."}
        </Alert>
      </section>
      <section in:swap class="grid min-w-0 grid-cols-1 gap-3 border-t border-divider pt-4">
        <h4 class="font-semibold">Task budget</h4>
        <div class="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <Field
            label="Maximum estimated cost per task (USD)"
            description={requiresCap(automation, pool)
              ? "Starts without approval need a limit."
              : "Enter 0 for no limit."}
            error={capError(automation, pool)}
          >
            <Input name="maxTaskUsd" type="number" step={0.01} steppers={false} bind:value={automation.maxTaskUsd} />
          </Field>
          {#if pool.hourlyUsd > 0}
            <div class="grid min-w-0 gap-1 text-sm/5 text-pretty text-muted tabular-nums">
              <p class="font-medium text-ink">
                {cost(fullRun(pool))} per {pool.ttlMinutes.toLocaleString()} min · {policy.monthlyUsd
                  ? cost(policy.monthlyUsd) + " monthly budget"
                  : "No monthly limit"}
              </p>
              <p>Each start or resume needs enough budget for a full run. Earlier runs count toward the limit.</p>
            </div>
          {:else}
            <BudgetNotice />
          {/if}
        </div>
      </section>
    {/if}
  {/if}
</div>
