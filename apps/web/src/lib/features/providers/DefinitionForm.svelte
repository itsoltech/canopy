<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
  import { untrack } from "svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import AcpCommandFields from "./AcpCommandFields.svelte";
  import AccentPicker from "./AccentPicker.svelte";
  import ConnectionFields from "./ConnectionFields.svelte";
  import EnvVarEditor from "./EnvVarEditor.svelte";
  import { draftOf, draftProblems, hasProblems, kindLabel, providerCall, saveRequest } from "./instances.ts";
  import RuntimeFields from "./RuntimeFields.svelte";
  import UserConfigurationFields from "./UserConfigurationFields.svelte";
  import ProviderSettingsEditor from "./ProviderSettingsEditor.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import MoveEnvironment from "./MoveEnvironment.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { settingsValidation } from "./settings-validation.svelte.ts";

  /**
   * The global definition of an instance (scope "All workers"): name and color, connection, runtime and variables.
   * Saving makes new configuration versions for the workers it runs on. Threads keep the instance's id; an instance
   * keeps its sessions when the connection changes.
   */
  let {
    instance,
    onsaved,
    class: className,
  }: {
    instance: ui.ProviderInstance;
    onsaved: (instance: ui.ProviderInstance | undefined) => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();

  let draft = $state(untrack(() => draftOf(instance)));
  let tried = $state(false);
  let busy = $state(false);
  let failure = $state<string>();

  const cli = settingsValidation(
    () => instance.harness,
    () => draft.settingsText,
  );

  // Back to the stored definition whenever another revision arrives (after a save, or a change elsewhere).
  // Only the revision: reloads swap in equal instance objects (worker status, model stars) and must keep typed edits.
  const revision = $derived(instance.revision);

  $effect.pre(() => {
    void revision;
    untrack(() => {
      draft = draftOf(instance);
      tried = false;
    });
  });

  const problems = $derived(draftProblems(draft, { builtIn: instance.builtIn, creating: false, takenIds: new Set() }));
  const shown = $derived(tried ? problems : { env: {} });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    tried = true;
    failure = undefined;

    if (cli.validate() || hasProblems(problems)) return;
    busy = true;

    try {
      const saved = await providerCall(
        "save",
        saveRequest(draft, { creating: false, expectedRevision: instance.revision }),
      );

      onsaved(saved.instance);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<form class={["settings-form settings-stack", className]} onsubmit={submit} novalidate>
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
      <Field layout="row" label="Instance ID" description="Fixed: threads store it.">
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
      title="Runtime"
      description={overview.computers.size > 0
        ? "This computer: CLI paths and homes. Launch arguments apply on every linked computer."
        : "For every worker; a worker can override paths for its system."}
    >
      <RuntimeFields
        harness={instance.harness}
        bind:binaryPath={draft.binaryPath}
        bind:homePath={draft.homePath}
        bind:shadowHomePath={draft.shadowHomePath}
        bind:launchArgs={draft.launchArgs}
        prefix="def"
      />
    </SettingsSection>
  {/if}
  {#if instance.harness === Provider.CLAUDE}
    <SettingsSection title="Claude configuration">
      <UserConfigurationFields bind:value={draft.userConfiguration} prefix="def" />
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
    description="Variables of the harness process. A secret is stored encrypted and never shown again."
  >
    {#if instance.harness !== Provider.ACP}<MoveEnvironment {instance} {onsaved} />{/if}
    <EnvVarEditor bind:rows={draft.env} kind={draft.kind} problems={shown.env} />
  </SettingsSection>

  {#if failure}<Alert tone="error">{failure}</Alert>{/if}
  <DialogActions>
    <Button variant="ghost" onclick={() => ((draft = draftOf(instance)), (tried = false))}>Discard changes</Button>
    <Button type="submit" variant="primary" loading={busy} disabled={cli.blocked}
      >{instance.harness === Provider.ACP ? "Save instance" : "Save for all workers"}</Button
    >
  </DialogActions>
</form>
