import type { ui } from "@canopy/contracts";
import { newAutomation, profileLabel, suggestId } from "@canopy/domain/pool-editor";
import { Field, Notice } from "../../../ui/components";
import { SettingAccess } from "../../settings/SettingAccess";
import { SettingChoice, SettingsGroup, SettingsRow, SettingToggle } from "../../settings/SettingsGroup";
import { usePoolProjects } from "./PoolProjects";
import { PoolNumber } from "./PoolField";
import type { Update } from "./steps";

export function AccessFields({
  pool,
  update,
  editing,
  all,
  setAll,
  automation,
}: {
  pool: ui.WorkerPool;
  update: Update;
  editing: boolean;
  all: boolean;
  setAll: (value: boolean) => void;
  automation: boolean;
}) {
  const { active, loaded, options: available } = usePoolProjects();
  const missing = pool.projectIds.filter((id) => !active.some((project) => project.id === id));

  const options = [...available, ...missing.map((id) => ({ id, name: "Unavailable · " + id.slice(-8) }))];

  return (
    <>
      <SettingsGroup>
        <Field
          label="Pool name"
          placeholder="Build workers"
          value={pool.name}
          maxLength={80}
          onChangeText={(name) =>
            update(({ pool: p }) => {
              if (!p) return;

              if (!editing && (!p.id || p.id === suggestId(p.name))) p.id = suggestId(name);
              p.name = name;
            })
          }
        />
        <SettingsRow title="Pool ID" description={editing ? "The pool ID is fixed." : "You can’t change the ID later."}>
          <Field
            label="Pool ID"
            hideLabel
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="build-workers"
            value={pool.id}
            editable={!editing}
            maxLength={63}
            onChangeText={(id) =>
              update(({ pool: p }) => {
                if (p) p.id = id;
              })
            }
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup>
        <SettingAccess
          title="Projects"
          options={options}
          ids={pool.projectIds}
          all={all}
          disabled={!loaded}
          description={all ? "Includes future projects." : undefined}
          onChange={(choice) => {
            setAll(choice.all);
            update(({ pool: p }) => {
              if (p) p.projectIds = [...choice.ids];
            });
          }}
        />
        <SettingToggle
          title="Allow automation"
          value={pool.allowAutomation}
          description={
            automation
              ? "Choose bots and agent permissions in the Automation step."
              : "Agents and bots with Full access can start workers without asking you."
          }
          onChange={(value) =>
            update(({ pool: p }) => {
              if (!p?.policy) return;
              p.allowAutomation = value;

              if (value && automation) p.policy.automation ??= newAutomation();
            })
          }
        />
      </SettingsGroup>
      {loaded && !all && missing.length > 0 && (
        <Notice error>Remove unavailable projects or choose other projects.</Notice>
      )}
    </>
  );
}

export function ConnectionFields({
  config,
  profiles,
  update,
}: {
  config: ui.PoolConfiguration;
  profiles: ui.PoolProfile[];
  update: Update;
}) {
  const pool = config.pool;

  if (!pool) return null;

  const options = profiles.map((profile) => ({
    label: profileLabel(profile),
    value: profile.provider + "/" + profile.profileId,
    wrapLabel: true,
  }));

  return (
    <>
      <SettingsGroup>
        <SettingChoice
          compact
          title="Agent profile"
          value={pool.profileId ? pool.provider + "/" + pool.profileId : "Choose a profile"}
          options={options}
          disabled={!profiles.length}
          onChange={(value) =>
            update(({ pool: p }) => {
              const profile = profiles.find((item) => item.provider + "/" + item.profileId === value);

              if (p && profile) {
                p.provider = profile.provider;
                p.profileId = profile.profileId;
              }
            })
          }
        />
        <SettingsRow title="Gateway address" description="Use the HTTPS address and port the worker can reach.">
          <Field
            label="Gateway address"
            hideLabel
            inputMode="url"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://gateway.example.com:8443"
            value={config.gatewayUrl}
            onChangeText={(value) =>
              update((draft) => {
                draft.gatewayUrl = value;
              })
            }
          />
        </SettingsRow>
        <SettingsRow
          title="Certificate fingerprint"
          description="For a private certificate, verify its SHA-256 fingerprint with the gateway operator."
        >
          <Field
            label="Certificate fingerprint"
            hideLabel
            placeholder="Optional"
            autoCapitalize="none"
            autoCorrect={false}
            value={config.fingerprint}
            onChangeText={(value) =>
              update((draft) => {
                draft.fingerprint = value;
              })
            }
          />
        </SettingsRow>
        <PoolNumber
          title="Runtime limit (minutes)"
          description="Choose 5 to 1,440 minutes. The worker stops even if a task is running."
          value={pool.ttlMinutes}
          onChange={(value) =>
            update(({ pool: p }) => {
              if (p) p.ttlMinutes = value;
            })
          }
        />
      </SettingsGroup>
      {profiles.length ? (
        <Notice>
          The worker receives this profile’s endpoint key and secrets. Choose a profile with a limited budget.
        </Notice>
      ) : (
        <Notice error>Add a Claude or Codex profile with a shared API endpoint, then reopen the pool.</Notice>
      )}
    </>
  );
}
