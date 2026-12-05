<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { ui, Provider, ProviderProfileKind } from "@canopy/contracts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import ProxyPicker from "#lib/features/proxies/ProxyPicker.svelte";
  import EnvVarEditor from "./EnvVarEditor.svelte";
  import { joinArgs, overrideDraftOf, overrideProblems, overrideRequest, providerCall } from "./instances.ts";
  import AcpCommandFields from "./AcpCommandFields.svelte";
  import RuntimeFields from "./RuntimeFields.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import UserConfigurationFields from "./UserConfigurationFields.svelte";
  import ProviderSettingsEditor from "./ProviderSettingsEditor.svelte";
  import { configurationDraftOf } from "./user-configuration.ts";
  import ReportedRuntimePaths from "./ReportedRuntimePaths.svelte";
  import { settingsValidation } from "./settings-validation.svelte.ts";

  /**
   * One worker's overrides of an instance (scope = that worker): paths and arguments for its system, its own
   * endpoint address or key (e.g. another network), and variables added or replaced by name. An empty field follows
   * the definition (shown as the placeholder). Saving makes a new configuration version for this worker only.
   */
  let {
    instance,
    worker,
    readOnly = "",
    onsaved,
    class: className,
  }: {
    instance: ui.ProviderInstance;
    worker: ui.Worker;
    readOnly?: string;
    onsaved: (instance: ui.ProviderInstance | undefined) => void;
    class?: ClassValue;
  } = $props();

  let remote = $state.raw<ui.InstanceOnWorker>();
  let remoteRuntime = $state.raw<ui.InstanceRuntime>();
  let loading = $state(false);
  let loaded = $state(false);
  const on = $derived(worker.nodeId ? remote : instance.workers.find((w) => w.workerId === worker.id));

  async function load() {
    loading = true;

    try {
      const result = decode(
        ui.GetInstanceWorkerResponseSchema,
        await requestJson("POST", `/api/workers/${worker.id}/instance`, { harness: instance.harness, id: instance.id }),
      );

      remote = result.worker;
      remoteRuntime = result.inheritedRuntime;
      loaded = true;
    } catch (cause) {
      failure = cause instanceof Error ? cause.message : "Could not load worker settings. Refresh and try again.";
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (worker.nodeId && !readOnly) void load();
  });

  /** Text fields of the form; "" = follow the definition. */
  const textOf = (draft: ReturnType<typeof overrideDraftOf>) => ({
    binaryPath: draft.binaryPath ?? "",
    homePath: draft.homePath ?? "",
    shadowHomePath: draft.shadowHomePath ?? "",
    launchArgs: draft.launchArgs ?? "",
  });

  let draft = $state(overrideDraftOf(undefined));
  let text = $state(textOf(overrideDraftOf(undefined)));
  let tried = $state(false);
  let busy = $state(false);
  let failure = $state<string>();

  const cli = settingsValidation(
    () => instance.harness,
    () => draft.settingsText,
  );

  // Back to the stored overrides whenever they change (after a save, or a change elsewhere). Compared by value:
  // reloads swap in equal objects and must keep typed edits; row keys are fresh on every draft.
  const storedKey = $derived(JSON.stringify(overrideDraftOf(on), (key, value) => (key === "key" ? undefined : value)));

  $effect.pre(() => {
    void storedKey;
    untrack(() => {
      const stored = overrideDraftOf(on);
      draft = stored;
      text = textOf(stored);
      tried = false;
    });
  });

  const merged = $derived({
    ...draft,
    binaryPath: instance.harness === Provider.ACP ? text.binaryPath || undefined : text.binaryPath.trim() || undefined,
    homePath: text.homePath.trim() || undefined,
    shadowHomePath: text.shadowHomePath.trim() || undefined,
    launchArgs: text.launchArgs.trim() || undefined,
  });

  const problems = $derived(overrideProblems(instance, merged));
  const shown = $derived(tried ? problems : { env: {} });
  const endpoint = $derived(instance.kind === ProviderProfileKind.CLIPROXYAPI);

  const inheritedRuntime = $derived(worker.nodeId ? remoteRuntime : instance.runtime);

  const inherited = $derived({
    binaryPath: inheritedRuntime?.binaryPath ?? "",
    homePath: inheritedRuntime?.homePath ?? "",
    shadowHomePath: inheritedRuntime?.shadowHomePath ?? "",
    launchArgs: joinArgs(inheritedRuntime?.launchArgs ?? []),
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    tried = true;
    failure = undefined;

    if (readOnly || loading || cli.validate() || Object.keys(problems.env).length > 0) return;
    busy = true;

    try {
      const request = overrideRequest(instance, worker.id, merged, on?.overrides?.settingsText);
      const saved = (await providerCall("worker", request)).instance;

      if (worker.nodeId) await load();
      onsaved(worker.nodeId ? undefined : saved);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<form class={["settings-form settings-stack", className]} onsubmit={submit} novalidate>
  {#if worker.nodeId && !loaded}
    {#if readOnly}
      <SettingsSection title="Overrides on {worker.name}">
        <p class="text-base/6 text-pretty text-zinc-500 sm:text-sm/6 dark:text-zinc-400">{readOnly}</p>
      </SettingsSection>
    {:else if failure}
      <Alert tone="error">{failure}</Alert>
      <div><Button {loading} onclick={load}>Refresh status</Button></div>
    {:else}
      <p role="status" class="text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">Loading worker overrides…</p>
    {/if}
  {:else}
    {#if instance.harness === Provider.CLAUDE}
      <ReportedRuntimePaths status={on} />
    {/if}
    <fieldset class="contents" disabled={!!readOnly || loading || (!!worker.nodeId && !loaded)}>
      {#if endpoint}
        <SettingsSection
          title="Connection on {worker.name}"
          description="Choose another saved proxy, or follow the instance's connection."
        >
          <ProxyPicker harness={instance.harness} bind:value={draft.proxyId} inherited />
        </SettingsSection>
      {/if}

      <SettingsSection
        title="{instance.harness === Provider.CLAUDE ? 'Claude Code' : 'Runtime'} on {worker.name}"
        description="Leave fields empty to use “All workers” settings."
      >
        {#if instance.harness === Provider.ACP}
          <AcpCommandFields
            bind:binaryPath={text.binaryPath}
            bind:args={draft.acpArgs}
            bind:overrideArgs={draft.acpArgsSet}
            inherited={{ binaryPath: inherited.binaryPath, launchArgs: inheritedRuntime?.launchArgs ?? [] }}
          />
        {:else}
          <RuntimeFields
            harness={instance.harness}
            bind:binaryPath={text.binaryPath}
            bind:homePath={text.homePath}
            bind:shadowHomePath={text.shadowHomePath}
            bind:launchArgs={text.launchArgs}
            {inherited}
            prefix="ovr"
          />
        {/if}
        {#if instance.harness === Provider.CODEX && instance.kind === ProviderProfileKind.NATIVE && !inheritedRuntime?.ownLogin}
          <UserConfigurationFields
            codexId={instance.id}
            bind:value={draft.userConfiguration}
            inherited={configurationDraftOf(inheritedRuntime?.userConfiguration, instance.harness)}
            prefix="ovr"
          />
        {/if}
      </SettingsSection>

      {#if instance.harness === Provider.CLAUDE}
        <SettingsSection title="Personal settings on {worker.name}">
          <UserConfigurationFields
            bind:value={draft.userConfiguration}
            inherited={configurationDraftOf(inheritedRuntime?.userConfiguration, instance.harness)}
            prefix="ovr"
          />
        </SettingsSection>
      {/if}

      <ProviderSettingsEditor
        harness={instance.harness}
        bind:value={draft.settingsText}
        error={cli.problem}
        readonly={busy || !!readOnly || loading}
        worker={{
          name: worker.name,
          inherited: inheritedRuntime?.settingsText ?? "",
        }}
      />

      <SettingsSection
        title="Environment on {worker.name}"
        description="Added to the definition's variables; the same name replaces one."
      >
        {#if instance.env.length > 0}
          <p class="text-sm/5 text-zinc-500 dark:text-zinc-400">
            All workers <span class="font-mono"
              >{instance.env.map((v) => (v.secret ? `${v.name}=••••` : `${v.name}=${v.value}`)).join("  ")}</span
            >
          </p>
        {/if}
        <EnvVarEditor bind:rows={draft.env} kind={instance.kind} problems={shown.env} />
      </SettingsSection>

      {#if failure}<Alert tone="error">{failure}</Alert>{/if}
      <DialogActions class="sm:flex-wrap">
        <Button
          variant="ghost"
          onclick={() => {
            const stored = overrideDraftOf(on);
            draft = stored;
            text = textOf(stored);
            tried = false;
          }}>Discard changes</Button
        >
        <Button type="submit" variant="primary" loading={busy} disabled={cli.blocked} class="max-w-full">
          <span class="truncate">Save for {worker.name}</span>
        </Button>
      </DialogActions>
    </fieldset>
  {/if}
</form>
