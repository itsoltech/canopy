<script lang="ts">
  import { Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
  import { untrack } from "svelte";
  import { ACP_AGENT_PRESETS } from "@canopy/domain/acp-agents";
  import { argumentRows, canAssignAcp, type AcpCommand } from "@canopy/ui/acp-agent";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import AcpCommandFields from "./AcpCommandFields.svelte";
  import AcpRegistry from "./AcpRegistry.svelte";
  import EnvVarEditor from "./EnvVarEditor.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ChoiceCard from "#lib/shared/ui/ChoiceCard.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import AccentPicker from "./AccentPicker.svelte";
  import ConnectionFields from "./ConnectionFields.svelte";
  import InstanceMark from "./InstanceMark.svelte";
  import {
    draftProblems,
    envRow,
    hasProblems,
    harnessName,
    idFromLabel,
    newDraft,
    providerCall,
    saveRequest,
    type DraftProblems,
  } from "./instances.ts";
  import RuntimeFields from "./RuntimeFields.svelte";
  import UserConfigurationFields from "./UserConfigurationFields.svelte";
  import WorkersField from "./WorkersField.svelte";

  /**
   * "Add provider": 1 Provider (the harnesses we run: Codex, Claude Code), 2 Identity (label, instance id,
   * optional accent color), 3 Config (connection, where it runs, runtime and launch arguments). Steps appear
   * without independent field motion. A Codex instance with its own login signs in from its detail once it runs.
   */
  let {
    open = $bindable(false),
    instances,
    workers,
    scope,
    onadded,
    prefill,
    setupProxy = false,
    deviceHarness,
  }: {
    open?: boolean;
    instances: readonly ui.ProviderInstance[];
    workers: readonly ui.Worker[];
    /** The page's worker: the new instance runs there (else on all workers). */
    scope: string | undefined;
    onadded: (instance: ui.ProviderInstance | undefined) => void;
    prefill?: ui.ProviderInstance | undefined;
    setupProxy?: boolean;
    deviceHarness?: Provider | undefined;
  } = $props();

  const steps = ["Provider", "Identity", "Config"] as const;
  let step = $state(0);
  let draft = $state(newDraft(Provider.CODEX, []));
  let tried = $state<number>(-1);
  let busy = $state(false);
  let failure = $state<string>();
  let source = $state("custom");
  let displayCommand = $state<AcpCommand>();
  let installPreset = $state(false);
  const preset = $derived(ACP_AGENT_PRESETS.find((agent) => agent.id === source));
  let installedWorker = $state("");
  const acp = $derived(draft.harness === Provider.ACP);
  const ownWorkers = $derived(workers.filter(canAssignAcp));

  $effect.pre(() => {
    if (!open) return;
    step = prefill || deviceHarness !== undefined ? 1 : 0;
    const initial = newDraft(prefill?.harness ?? deviceHarness ?? Provider.CODEX, scope ? [scope] : []);

    if (deviceHarness !== undefined) initial.kind = ProviderProfileKind.NATIVE;

    if (prefill) {
      initial.kind = ProviderProfileKind.CLIPROXYAPI;
      initial.label = `${harnessName(prefill.harness)} proxy`;
      initial.id = idFromLabel(initial.label);
      initial.accentColor = prefill.accentColor;
    }

    source = "custom";
    displayCommand = undefined;
    installPreset = false;
    installedWorker = "";

    if (initial.harness === Provider.ACP)
      initial.workerIds = initial.workerIds.filter((id) => untrack(() => ownWorkers.some((w) => w.id === id)));
    draft = initial;
    tried = -1;
    failure = undefined;
  });

  const taken = $derived(new Set(instances.filter((i) => i.harness === draft.harness).map((i) => i.id)));
  const problems = $derived(draftProblems(draft, { builtIn: false, creating: true, takenIds: taken }));

  /** Problems of the current step only, once the user tried to go on. */
  const shown = $derived<DraftProblems>(
    tried < step
      ? { env: {} }
      : step === 1
        ? { env: {}, ...(problems.label && { label: problems.label }), ...(problems.id && { id: problems.id }) }
        : step === 2
          ? problems
          : { env: {} },
  );

  const stepBlocked = (s: number) =>
    s === 1
      ? Boolean(problems.label || problems.id)
      : s === 2
        ? hasProblems(problems)
        : acp && source === "registry" && !installedWorker;

  function go(to: number) {
    step = to;
  }

  function next() {
    tried = step;

    if (stepBlocked(step)) return;

    if (step === 0 && preset && installedWorker) fillCommand(preset);
    go(step + 1);
  }

  function setLabel(label: string) {
    draft.label = label;

    if (!draft.idEdited) draft.id = idFromLabel(label);
  }

  function chooseHarness(harness: Provider) {
    if (draft.harness === harness) return;

    if (harness === Provider.ACP || acp) {
      const ids = scope && (harness !== Provider.ACP || ownWorkers.some((w) => w.id === scope)) ? [scope] : [];
      draft = newDraft(harness, ids);
      source = "custom";
      displayCommand = undefined;
      installPreset = false;
      installedWorker = "";
    } else {
      draft.harness = harness;
      draft.userConfiguration = newDraft(harness, []).userConfiguration;
      draft.ownLogin = false;

      if (harness === Provider.ANTIGRAVITY) {
        draft.kind = ProviderProfileKind.NATIVE;
        draft.proxyId = "";
        draft.homePath = "";
        draft.launchArgs = "";
      }
    }
  }

  function fillCommand(command?: AcpCommand) {
    displayCommand = command;
    installedWorker = command?.workerId ?? "";
    draft = newDraft(
      Provider.ACP,
      installedWorker ? [installedWorker] : scope && ownWorkers.some((w) => w.id === scope) ? [scope] : [],
    );
    setLabel(command?.name ?? "");
    draft.binaryPath = command?.command ?? "";
    draft.acpArgs = argumentRows(command?.args ?? []);
    draft.env = (command?.env ?? []).map((row) => envRow({ name: row.name, value: row.value }));
    tried = -1;

    if (installedWorker) go(1);
  }

  async function add(event: SubmitEvent) {
    event.preventDefault();

    if (step < 2) return next();
    tried = 2;

    if (stepBlocked(1)) return go(1);

    if (stepBlocked(2)) return;
    busy = true;
    failure = undefined;

    try {
      const saved = await providerCall("save", saveRequest(draft, { creating: true, expectedRevision: 0n }));
      open = false;
      onadded(saved.instance);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }

  const harnesses = [
    { value: Provider.CODEX, description: "OpenAI's coding agent (codex app-server)." },
    { value: Provider.CLAUDE, description: "Anthropic's Claude Code (Agent SDK)." },
    { value: Provider.GROK, description: "xAI's Grok CLI (Agent Client Protocol)." },
    { value: Provider.ANTIGRAVITY, description: "Google’s Antigravity CLI (agy)." },
    { value: Provider.ACP, description: "Run an agent that supports the Agent Client Protocol." },
  ];
</script>

<Dialog bind:open title="Add provider" description="Defined once, synced to the workers you choose." size="lg">
  <form class="grid gap-6" onsubmit={add} novalidate>
    <ol role="list" class="flex items-center gap-2 text-sm/5 sm:text-xs/5">
      {#each steps as label, i (label)}
        <li class="flex min-w-0 items-center gap-2">
          {#if i > 0}<span class="h-px w-4 shrink-0 bg-zinc-950/10 dark:bg-white/10" aria-hidden="true"></span>{/if}
          <span
            class={[
              "grid size-6 shrink-0 place-items-center rounded-full font-medium sm:size-5",
              i <= step ? "bg-action text-on-accent" : "bg-zinc-950/5 text-zinc-500 dark:bg-white/8 dark:text-zinc-400",
            ]}
            aria-hidden="true">{i + 1}</span
          >
          <span
            class={[
              "truncate",
              i === step ? "font-medium text-zinc-950 dark:text-white" : "text-zinc-500 dark:text-zinc-400",
            ]}
            aria-current={i === step ? "step" : undefined}>{label}</span
          >
        </li>
      {/each}
    </ol>

    {#if acp && step > 0}
      <div class="flex min-w-0 items-center gap-2 text-sm/5 font-medium">
        <InstanceMark
          instance={{ harness: Provider.ACP, accentColor: draft.accentColor, agentId: displayCommand?.id }}
        />
        <span class="break-anywhere">{displayCommand?.name || "Custom command"}</span>
      </div>
    {/if}
    <div class="grid">
      {#key step}
        <div class="col-start-1 row-start-1 grid min-w-0 gap-5">
          {#if step === 0}
            <fieldset class="grid gap-2">
              <legend class="sr-only">Provider</legend>
              {#each harnesses.filter((h) => !setupProxy || (h.value !== Provider.ANTIGRAVITY && h.value !== Provider.ACP)) as h (h.value)}
                <ChoiceCard
                  name="harness"
                  checked={draft.harness === h.value}
                  title={harnessName(h.value)}
                  description={h.description}
                  onchange={() => chooseHarness(h.value)}
                >
                  {#snippet leading()}<InstanceMark
                      instance={{ harness: h.value, accentColor: "" }}
                      class="size-9"
                    />{/snippet}
                </ChoiceCard>
              {/each}
            </fieldset>
            {#if acp}
              <Field label="Agent command" description="Choose an agent to install or use a command on your worker.">
                <Select
                  value={source}
                  options={[
                    { value: "custom", label: "Custom command" },
                    ...ACP_AGENT_PRESETS.map((p) => ({ value: p.id, label: p.name })),
                    { value: "registry", label: "Browse agents" },
                  ]}
                  onchange={(id) => {
                    if (id !== source) {
                      source = id;
                      installPreset = false;
                      fillCommand(ACP_AGENT_PRESETS.find((p) => p.id === id));
                    }
                  }}
                >
                  {#snippet leading(option)}
                    {#if option.value === "registry"}<Icon name="magnifying-glass" />{:else}<ProviderIcon
                        provider="ACP"
                        agentId={option.value}
                      />{/if}
                  {/snippet}
                </Select>
              </Field>
              {#if preset?.help}<p class="text-sm/5 text-muted">{preset.help}</p>{/if}
              {#if source === "registry" || installPreset}
                {#key source}<AcpRegistry {workers} {scope} {preset} oninstalled={fillCommand} />{/key}
              {/if}
            {/if}
          {:else if step === 1}
            <div class="grid gap-4 sm:grid-cols-2">
              <Field label="Label" error={shown.label}>
                <Input
                  name="label"
                  bind:value={() => draft.label, setLabel}
                  placeholder={draft.kind === ProviderProfileKind.NATIVE ? "Team agent" : "Team proxy"}
                  autocomplete="off"
                  data-autofocus
                />
              </Field>
              <Field
                label="Instance ID"
                description="Lowercase letters, digits, - and _. Threads store it; it cannot change."
                error={shown.id}
              >
                <Input
                  name="id"
                  bind:value={() => draft.id, (id: string) => ((draft.id = id.toLowerCase()), (draft.idEdited = true))}
                  placeholder={draft.kind === ProviderProfileKind.NATIVE ? "team-agent" : "team-proxy"}
                  autocomplete="off"
                  spellcheck="false"
                  class="font-mono"
                />
              </Field>
            </div>
            <AccentPicker name="new-accent" bind:value={draft.accentColor} />
          {:else}
            {#if acp}
              <AcpCommandFields bind:binaryPath={draft.binaryPath} bind:args={draft.acpArgs} error={shown.command} />
              <div class="grid min-w-0 gap-2">
                <h3 class="text-base/6 font-medium sm:text-sm/6">Environment</h3>
                <EnvVarEditor bind:rows={draft.env} kind={draft.kind} problems={shown.env} />
              </div>
            {:else}
              <ConnectionFields
                harness={draft.harness}
                bind:kind={draft.kind}
                bind:proxyId={draft.proxyId}
                bind:ownLogin={draft.ownLogin}
                errors={shown}
                prefix="new"
              />
            {/if}
            {#if draft.harness === Provider.CODEX && draft.kind === ProviderProfileKind.NATIVE && !draft.ownLogin}
              <UserConfigurationFields codexId={draft.id} bind:value={draft.userConfiguration} prefix="new" />
            {/if}
            {#if setupProxy && draft.kind === ProviderProfileKind.CLIPROXYAPI}
              <p class="text-sm/6 text-zinc-600 dark:text-zinc-400">
                Your endpoint receives the agent’s model requests. Check how it handles task data.
              </p>
            {/if}
            <WorkersField
              workers={acp ? ownWorkers : workers}
              allowAll={!acp}
              disabled={!!installedWorker}
              allWorkers={draft.allWorkers}
              workerIds={draft.workerIds}
              error={shown.workers}
              onchange={(w) => ((draft.allWorkers = w.allWorkers), (draft.workerIds = w.workerIds))}
            />
            {#if draft.harness === Provider.CLAUDE}
              <UserConfigurationFields bind:value={draft.userConfiguration} prefix="new" />
            {/if}
            {#if !acp}<Disclosure summaryClass="text-base/6 font-medium sm:text-sm/6">
                {#snippet summary()}{draft.harness === Provider.ANTIGRAVITY
                    ? "Runtime"
                    : "Runtime and launch arguments"}{/snippet}
                <div class="pt-3">
                  <RuntimeFields
                    harness={draft.harness}
                    bind:binaryPath={draft.binaryPath}
                    bind:homePath={draft.homePath}
                    bind:shadowHomePath={draft.shadowHomePath}
                    bind:launchArgs={draft.launchArgs}
                    prefix="new"
                  />
                </div>
              </Disclosure>{/if}
          {/if}
        </div>
      {/key}
    </div>

    {#if failure}<Alert tone="error">{failure}</Alert>{/if}
    <DialogActions>
      {#if step > 0}<Button variant="ghost" onclick={() => go(step - 1)}>Back</Button>{:else}<Button
          variant="ghost"
          onclick={() => (open = false)}>Cancel</Button
        >{/if}
      {#if step === 0 && preset?.registryIds.length && !installPreset}
        <Button onclick={() => (installPreset = true)}>Install on worker</Button>
      {/if}
      {#if step !== 0 || !acp || source !== "registry" || installedWorker}<Button
          type="submit"
          variant="primary"
          loading={busy}
          >{step === 0 && preset ? "Use installed command" : step < 2 ? "Continue" : "Add instance"}</Button
        >{/if}
    </DialogActions>
  </form>
</Dialog>
