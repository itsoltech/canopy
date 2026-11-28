import { AcpCommandFields } from "./AcpCommandFields";
import { argumentRows } from "@canopy/ui/acp-agent";
import { useState } from "react";
import { Text } from "react-native";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  Provider,
  ProviderConfigurationMode,
  ProviderProfileKind,
  ProviderUserConfigurationSchema,
  type ui,
} from "@canopy/contracts";
import { Button, Field, Notice } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { ProxyPicker } from "../providers/ProxyPicker";
import { SettingsActions, SettingsSection, SettingToggle } from "./SettingsGroup";
import { ResourceState, useSettingsResource } from "./resource";
import { EnvironmentFields, environmentDrafts, environmentInput, environmentProblems } from "./EnvironmentFields";
import { ClaudeConfigurationFields } from "./ClaudeConfigurationFields";
import { CodexHomeField } from "./CodexHomeField";
import { ProviderSettingsEditor } from "./ProviderSettingsEditor";
import { providerSettingsError } from "./provider-settings-error";
import { useProviderSettingsDraft } from "./useProviderSettingsDraft";

/**
 * One worker's overrides of an instance (web: OverrideForm): another saved proxy, paths and arguments for its
 * system, and variables added or replaced by name. Empty fields follow the definition (shown as placeholders).
 */
export function WorkerOverrides({
  instance,
  worker,
  onSaved,
}: {
  instance: ui.ProviderInstance;
  worker: ui.Worker;
  onSaved: () => void;
}) {
  const resource = useSettingsResource(
    `GetInstanceWorker:${worker.id}/${instance.harness}/${instance.id}`,
    (api) => api.getInstanceWorker({ workerId: worker.id, harness: instance.harness, id: instance.id }),
    true,
    providerSettingsError,
  );

  const [resetCount, reset] = useState(0);
  const discard = () => reset((count) => count + 1);
  const stored = resource.data?.worker;

  return (
    <ResourceState resource={resource}>
      {stored || resource.initialLoading ? (
        <OverrideFields
          key={`${worker.id}/${resource.data ? "loaded" : "loading"}/${stored?.overrides?.proxyId ?? ""}/${resetCount}`}
          instance={instance}
          worker={worker}
          overrides={stored?.overrides}
          inherited={resource.data?.inheritedRuntime ?? instance.runtime}
          busy={resource.busy}
          error={resource.inlineError}
          discard={discard}
          save={async (overrides) => {
            const result = await resource.run((api) =>
              api.setInstanceWorker({ workerId: worker.id, harness: instance.harness, id: instance.id, overrides }),
            );

            if (result) {
              discard();
              onSaved();
            }

            return !!result;
          }}
        />
      ) : null}
    </ResourceState>
  );
}

type Overrides = MessageInitShape<typeof ui.InstanceOverridesInputSchema>;

interface OverrideFieldsProps {
  instance: ui.ProviderInstance;
  worker: ui.Worker;
  overrides: ui.InstanceOverrides | undefined;
  inherited: ui.InstanceRuntime | undefined;
  busy: boolean;
  error: string;
  discard: () => void;
  save: (overrides: Overrides) => Promise<boolean>;
}

function useOverrides({ instance, overrides, save }: Pick<OverrideFieldsProps, "instance" | "overrides" | "save">) {
  const [userConfiguration, setUserConfiguration] = useState(overrides?.userConfiguration);
  const [binaryPath, setBinary] = useState(overrides?.binaryPath ?? "");
  const [homePath, setHome] = useState(overrides?.homePath ?? "");
  const [shadowHomePath, setShadow] = useState(overrides?.shadowHomePath ?? "");
  const acp = instance.harness === Provider.ACP;
  const [acpArgs, setAcpArgs] = useState(() => argumentRows(overrides?.launchArgs ?? []));
  const [launchArgs, setArgs] = useState(overrides?.launchArgs.join("\n") ?? "");
  const [argsSet, setArgsSet] = useState(overrides?.launchArgsSet ?? false);
  const [proxyId, setProxy] = useState(overrides?.proxyId ?? "");
  const [env, setEnv] = useState(environmentDrafts(overrides?.env ?? []));
  const problems = environmentProblems(instance.kind, env);
  const settings = useProviderSettingsDraft(instance.harness, overrides?.settingsText);

  async function saveOverrides() {
    if (!settings.canSave()) return;

    if (acp) {
      await save({
        binaryPath: binaryPath || undefined,
        launchArgsSet: argsSet,
        launchArgs: argsSet ? acpArgs.map((row) => row.value) : [],
        env: environmentInput(env),
      });

      return;
    }

    await save({
      ...(binaryPath.trim() && { binaryPath: binaryPath.trim() }),
      ...(homePath.trim() && { homePath: homePath.trim() }),
      ...(shadowHomePath.trim() && { shadowHomePath: shadowHomePath.trim() }),
      launchArgsSet: argsSet,
      launchArgs: launchArgs.split("\n").filter(Boolean),
      ...(proxyId && { proxyId }),
      env: environmentInput(env),
      settingsText: settings.settingsText,
      userConfiguration,
    });
  }

  return {
    userConfiguration,
    setUserConfiguration,
    binaryPath,
    setBinary,
    homePath,
    setHome,
    shadowHomePath,
    setShadow,
    acpArgs,
    setAcpArgs,
    launchArgs,
    setArgs,
    argsSet,
    setArgsSet,
    proxyId,
    setProxy,
    env,
    setEnv,
    acp,
    problems,
    settings,
    saveOverrides,
  };
}

function OverrideFields({ instance, worker, overrides, inherited, busy, error, save, discard }: OverrideFieldsProps) {
  const c = useColors();
  const draft = useOverrides({ instance, overrides, save });

  return (
    <>
      {instance.kind === ProviderProfileKind.CLIPROXYAPI && (
        <SettingsSection
          title={`Connection on ${worker.name}`}
          description="Choose another saved proxy, or follow the instance's connection."
        >
          <ProxyPicker harness={instance.harness} value={draft.proxyId} onChange={draft.setProxy} inherited />
        </SettingsSection>
      )}
      {draft.acp ? (
        <AcpCommandFields
          binaryPath={draft.binaryPath}
          onBinary={draft.setBinary}
          args={draft.acpArgs}
          onArgs={draft.setAcpArgs}
          inherited={{ binaryPath: inherited?.binaryPath ?? "", launchArgs: inherited?.launchArgs ?? [] }}
          overrideArgs={draft.argsSet}
          onOverride={draft.setArgsSet}
        />
      ) : (
        <SettingsSection
          title={`Runtime on ${worker.name}`}
          description="Empty fields follow the definition (shown greyed out)."
        >
          {instance.harness === Provider.CODEX &&
            instance.kind === ProviderProfileKind.NATIVE &&
            !inherited?.ownLogin && (
              <CodexHomeField
                instanceId={instance.id}
                value={draft.userConfiguration}
                inherited={inherited?.userConfiguration?.mode ?? ProviderConfigurationMode.UNSPECIFIED}
                onChange={draft.setUserConfiguration}
              />
            )}
          {path("CLI path", draft.binaryPath, draft.setBinary, inherited?.binaryPath)}
          {instance.harness !== Provider.ANTIGRAVITY &&
            path("CLI home path", draft.homePath, draft.setHome, inherited?.homePath)}
          {path(
            instance.harness === Provider.ANTIGRAVITY
              ? "Managed skills home"
              : instance.harness === Provider.CODEX
                ? "Private state directory"
                : "Shadow home path",
            draft.shadowHomePath,
            draft.setShadow,
            inherited?.shadowHomePath,
          )}
          {instance.harness !== Provider.ANTIGRAVITY && (
            <SettingToggle title="Override launch arguments" value={draft.argsSet} onChange={draft.setArgsSet} />
          )}
          {instance.harness !== Provider.ANTIGRAVITY && draft.argsSet && (
            <Field
              label="Launch arguments · one per line"
              value={draft.launchArgs}
              onChangeText={draft.setArgs}
              placeholder={inherited?.launchArgs.join("\n")}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
            />
          )}
        </SettingsSection>
      )}
      {instance.harness === Provider.CLAUDE && (
        <SettingsSection title={`Claude configuration on ${worker.name}`}>
          <ClaudeConfigurationFields
            value={draft.userConfiguration}
            inherited={create(ProviderUserConfigurationSchema, inherited?.userConfiguration)}
            onChange={draft.setUserConfiguration}
          />
        </SettingsSection>
      )}
      <ProviderSettingsEditor
        harness={instance.harness}
        value={draft.settings.value}
        onChange={draft.settings.change}
        problem={draft.settings.problem}
        worker={{ name: worker.name, inherited: inherited?.settingsText }}
        busy={busy}
      />
      <SettingsSection
        title={`Environment on ${worker.name}`}
        description="Added to the definition's variables; the same name replaces one."
      >
        {instance.env.length > 0 && (
          <Text style={[styles.workMeta, { color: c.muted }]}>
            Definition: {instance.env.map((v) => (v.secret ? `${v.name}=••••` : `${v.name}=${v.value}`)).join("  ")}
          </Text>
        )}
        <EnvironmentFields problems={draft.problems} value={draft.env} onChange={draft.setEnv} />
      </SettingsSection>
      {!!error && <Notice error>{error}</Notice>}
      <SettingsActions>
        <Button variant="ghost" title="Discard changes" disabled={busy} onPress={discard} />
        <Button
          variant="primary"
          title={`Save for ${worker.name}`}
          busy={busy}
          disabled={draft.settings.saveBlocked || !!draft.problems.size}
          onPress={() => void draft.saveOverrides()}
        />
      </SettingsActions>
    </>
  );
}

function path(label: string, value: string, set: (v: string) => void, placeholder = "") {
  return (
    <Field
      label={label}
      value={value}
      onChangeText={set}
      placeholder={placeholder}
      autoCapitalize="none"
      autoCorrect={false}
    />
  );
}
