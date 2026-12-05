<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
  import { onDestroy, untrack } from "svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import AcpCommandFields from "./AcpCommandFields.svelte";
  import AccentPicker from "./AccentPicker.svelte";
  import ConnectionFields from "./ConnectionFields.svelte";
  import EnvVarEditor from "./EnvVarEditor.svelte";
  import { draftOf, draftProblems, hasProblems, instanceKeyOf, kindLabel } from "./instances.ts";
  import RuntimeFields from "./RuntimeFields.svelte";
  import UserConfigurationFields from "./UserConfigurationFields.svelte";
  import ProviderSettingsEditor from "./ProviderSettingsEditor.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import MoveEnvironment from "./MoveEnvironment.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { settingsValidation } from "./settings-validation.svelte.ts";
  import { definitionEdits, reconcileDefinition, type RuntimeEdit } from "./definition-edits.ts";
  import type { ProvidersState } from "./providers-state.svelte.ts";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";

  /**
   * The global definition of an instance (scope "All workers"): name and color, connection, runtime and variables.
   * Saving makes new configuration versions for the workers it runs on. Threads keep the instance's id; an instance
   * keeps its sessions when the connection changes.
   */
  let {
    instance,
    providers,
    onsaved,
    class: className,
  }: {
    instance: ui.ProviderInstance;
    providers: ProvidersState;
    onsaved: (instance: ui.ProviderInstance | undefined) => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();

  let stored = $state.raw(untrack(() => instance));
  let baseline = $state.raw(untrack(() => draftOf(instance)));
  let draft = $state(untrack(() => draftOf(instance)));
  let tried = $state(false);
  let busy = $state(false);
  let failure = $state<string>();
  const autosave = $derived(instance.harness === Provider.CLAUDE && instance.kind === ProviderProfileKind.NATIVE);
  let runtimeStatus = $state<"saved" | "saving" | undefined>();
  let runtimeFailure = $state<string>();
  let runtimeEdits = $state.raw<RuntimeEdit>({});
  let latestRuntimeWrite = 0;
  let attached = true;

  onDestroy(() => (attached = false));

  const cli = settingsValidation(
    () => instance.harness,
    () => draft.settingsText,
  );

  function applySaved(saved: ui.ProviderInstance, acknowledged: Partial<ReturnType<typeof draftOf>> = {}) {
    if (saved.revision < stored.revision) return;
    const next = draftOf(saved);

    reconcileDefinition(draft, { ...baseline, ...acknowledged }, next);
    stored = saved;
    baseline = next;
  }

  $effect.pre(() => {
    const current = instance;

    // The list can receive our new revision before the write returns its acknowledged fields.
    if (busy || runtimeStatus === "saving") return;
    untrack(() => {
      if (current.revision > stored.revision) applySaved(current);
    });
  });

  const problems = $derived(draftProblems(draft, { builtIn: instance.builtIn, creating: false, takenIds: new Set() }));
  const shown = $derived(tried ? problems : { env: {} });
  const dirty = $derived(Object.keys(definitionEdits(baseline, draft)).length > 0);

  async function saveRuntime(edits: RuntimeEdit, retry = false) {
    runtimeEdits = { ...runtimeEdits, ...edits };
    const submitted = runtimeEdits;
    const write = ++latestRuntimeWrite;
    runtimeStatus = "saving";
    runtimeFailure = undefined;

    try {
      if (retry) {
        await providers.reload();
        const fresh = providers.find(instanceKeyOf(stored));

        if (fresh) applySaved(fresh);
      }

      const saved = await providers.saveDefinition(stored, submitted);

      if (attached) applySaved(saved, submitted);

      if (write !== latestRuntimeWrite) return;
      runtimeEdits = {};
      runtimeStatus = "saved";
    } catch (error) {
      if (write !== latestRuntimeWrite) return;
      runtimeStatus = undefined;
      runtimeFailure = error instanceof Error ? error.message : String(error);

      if (!attached) toast("Claude settings could not be saved", { tone: "error" });
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    tried = true;
    failure = undefined;

    if (busy || runtimeStatus === "saving" || !dirty || cli.validate() || hasProblems(problems)) return;
    busy = true;

    try {
      const edits = definitionEdits(baseline, $state.snapshot(draft));
      const saved = await providers.saveDefinition(stored, edits);
      applySaved(saved, edits);
      runtimeEdits = {};
      runtimeFailure = undefined;
      tried = false;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }

  function discard() {
    draft = draftOf(stored);
    runtimeEdits = {};
    runtimeFailure = undefined;
    failure = undefined;
    tried = false;
  }
</script>

<form class={["settings-form settings-stack", className]} onsubmit={submit} inert={busy} novalidate>
  <SettingsSection title="Identity">
    <div>
      <Field layout="row" label="Display name" description="Shown in lists and the model picker." error={shown.label}>
        <Input
          name="label"
          bind:value={draft.label}
          placeholder={instance.harness === Provider.ACP ? "Team agent" : kindLabel(draft.kind)}
          autocomplete="off"
        />
      </Field>
      <Field layout="row" label="Instance ID" description="This ID stays the same when you rename the instance.">
        <Input name="id" value={instance.id} readonly class="font-mono text-zinc-500" />
      </Field>
    </div>
    <AccentPicker name="accent" bind:value={draft.accentColor} />
  </SettingsSection>

  {#if instance.harness !== Provider.ACP}
    <SettingsSection
      title={instance.harness === Provider.ANTIGRAVITY ? "Device login" : "Connection"}
      description={instance.harness === Provider.ANTIGRAVITY
        ? undefined
        : "Connection changes apply from the next turn."}
    >
      <ConnectionFields
        harness={instance.harness}
        bind:kind={draft.kind}
        bind:proxyId={draft.proxyId}
        bind:ownLogin={draft.ownLogin}
        errors={shown}
        prefix="def"
      />
      {#if instance.harness === Provider.CODEX && draft.kind === ProviderProfileKind.NATIVE && !draft.ownLogin}
        <UserConfigurationFields codexId={instance.id} bind:value={draft.userConfiguration} prefix="def" />
      {/if}
    </SettingsSection>
  {/if}
  {#if instance.harness === Provider.ACP}
    <SettingsSection title="Command"
      ><AcpCommandFields
        bind:binaryPath={draft.binaryPath}
        bind:args={draft.acpArgs}
        error={shown.command}
      /></SettingsSection
    >
  {:else}
    <SettingsSection
      title={instance.harness === Provider.CLAUDE ? "Claude Code" : "Runtime"}
      description={overview.computers.size > 0
        ? "Paths apply on this computer. Launch arguments also apply on linked computers."
        : "Set paths for all workers here or choose a worker to set its paths."}
    >
      {#snippet actions()}
        {#if autosave}
          <p role="status" class="text-base/6 text-muted sm:text-sm/6">
            {runtimeStatus === "saving"
              ? "Saving…"
              : runtimeStatus === "saved"
                ? "Saved automatically"
                : "Saves automatically"}
          </p>
        {/if}
      {/snippet}
      <RuntimeFields
        harness={instance.harness}
        bind:binaryPath={draft.binaryPath}
        bind:homePath={draft.homePath}
        bind:shadowHomePath={draft.shadowHomePath}
        bind:launchArgs={draft.launchArgs}
        oncommit={autosave ? (edits) => void saveRuntime(edits) : undefined}
        prefix="def"
      />
    </SettingsSection>
  {/if}
  {#if instance.harness === Provider.CLAUDE}
    <SettingsSection
      title="Personal settings"
      description={autosave ? "Options save when selected and paths save when you leave the field." : undefined}
    >
      <UserConfigurationFields
        bind:value={draft.userConfiguration}
        oncommit={autosave ? (userConfiguration) => void saveRuntime({ userConfiguration }) : undefined}
        prefix="def"
      />
      {#if runtimeFailure}
        <Alert tone="error" title="Could not save Claude settings">
          <p>Your changes are still in this form.</p>
          <Disclosure align="center">
            {#snippet summary()}Show details{/snippet}
            <p>{runtimeFailure}</p>
          </Disclosure>
          {#snippet actions()}
            <Button size="sm" onclick={() => void saveRuntime({}, true)}>Retry save</Button>
          {/snippet}
        </Alert>
      {/if}
    </SettingsSection>
  {/if}

  <ProviderSettingsEditor
    harness={instance.harness}
    bind:value={draft.settingsText}
    error={cli.problem}
    readonly={busy}
  />

  <SettingsSection
    title="Environment"
    description="Set environment variables for the provider. Canopy encrypts and hides secrets after saving."
  >
    {#if instance.harness !== Provider.ACP}<MoveEnvironment {instance} {onsaved} />{/if}
    <EnvVarEditor bind:rows={draft.env} kind={draft.kind} problems={shown.env} />
  </SettingsSection>

  {#if failure}<Alert tone="error">{failure}</Alert>{/if}
  <DialogActions>
    <Button variant="ghost" disabled={!dirty || runtimeStatus === "saving"} onclick={discard}>Discard changes</Button>
    <Button
      type="submit"
      variant="primary"
      loading={busy}
      disabled={!dirty || cli.blocked || runtimeStatus === "saving"}
      >{autosave
        ? "Save remaining changes"
        : instance.harness === Provider.ACP
          ? "Save instance"
          : "Save for all workers"}</Button
    >
  </DialogActions>
</form>
