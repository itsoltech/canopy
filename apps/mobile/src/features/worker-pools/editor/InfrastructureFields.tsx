import { Fragment, useState } from "react";
import type { ui } from "@canopy/contracts";
import {
  automaticCloud,
  boatAutoImage,
  boatSizes,
  canChooseCloudSetup,
  cloudRateHint,
  cloudSetupOptions,
  configurationInfrastructure,
  dockerFields,
  dockerHostMode,
  infrastructureChoices,
  publicFieldError,
  selectBoatSize,
  selectInfrastructure,
  setManualImage,
  type Infrastructure,
  type PublicField,
} from "@canopy/domain/pool-editor";
import { Field, Notice } from "../../../ui/components";
import { PickerSheet } from "../../../ui/Picker";
import {
  SettingChoice,
  SettingOptions,
  SettingSelectRow,
  SettingsGroup,
  SettingToggle,
} from "../../settings/SettingsGroup";
import { automaticBoat, boatSetupCost } from "../pools";
import { DockerHost } from "./DockerHost";
import { PoolCredential } from "./PoolCredential";
import { PoolNumber } from "./PoolField";
import type { Update } from "./steps";

interface Props {
  config: ui.PoolConfiguration;
  original?: ui.PoolConfiguration;
  snapshot: ui.WorkerPoolsSnapshot;
  update: Update;
}

function InfrastructureChoice({ config, snapshot, update }: Props) {
  const [open, setOpen] = useState(false);
  const entry = configurationInfrastructure(config);
  const options = infrastructureChoices(snapshot.adapters);
  const unavailable = options.find((item) => item.value === config.infrastructure)?.disabled;
  const groups = [...new Set(options.map((item) => item.group))];
  const title = "Run workers on";

  return (
    <SettingsGroup>
      <SettingSelectRow
        compact
        title={title}
        value={entry?.name ?? config.infrastructure}
        description={entry?.id === "boat" ? undefined : entry?.hint}
        disabled={Boolean(config.revision)}
        expanded={open}
        onPress={() => setOpen(true)}
      >
        <PickerSheet
          title={title}
          visible={open}
          onClose={() => setOpen(false)}
          value={config.infrastructure}
          sections={groups.map((group) => ({
            title: groups.length > 1 ? group : undefined,
            wrapTitle: true,
            options: options.filter((item) => item.group === group),
          }))}
          onSelect={(id) => update((draft) => selectInfrastructure(draft, id, snapshot))}
        />
      </SettingSelectRow>
      {unavailable && (
        <Notice error>This infrastructure is unavailable. Ask the gateway operator to restore access.</Notice>
      )}
      {canChooseCloudSetup(config, snapshot.adapters) && (
        <SettingOptions
          title="Machine setup"
          value={automaticCloud(config.pool) ? "automatic" : "private"}
          options={cloudSetupOptions}
          onChange={(mode) => update((draft) => selectInfrastructure(draft, draft.infrastructure, snapshot, mode))}
        />
      )}
    </SettingsGroup>
  );
}

function BoatSetup({
  pool,
  original,
  supported,
  update,
}: {
  pool: ui.WorkerPool;
  original?: ui.WorkerPool;
  supported: boolean;
  update: (change: (draft: ui.WorkerPool) => void) => void;
}) {
  const automatic = automaticBoat(pool);
  const [snapshotName, setSnapshotName] = useState(original && !automaticBoat(original) ? original.image : "");
  const mode = automatic ? "auto" : "saved";

  return (
    <>
      {supported && (
        <SettingOptions
          title="Machine setup"
          value={mode}
          options={[
            { value: "auto", label: "Automatic" },
            { value: "saved", label: "Saved snapshot" },
          ]}
          onChange={(next) => {
            if (next === mode) return;

            if (next === "auto") setSnapshotName(pool.image);
            update((draft) => {
              draft.image = next === "auto" ? boatAutoImage : snapshotName;

              if (next === "auto") draft.runSetup = false;
            });
          }}
        />
      )}
      {automatic ? (
        <Notice>
          Canopy prepares a private machine for the first worker, including a test or standby worker. It installs Git
          and your agent’s CLI. It sets up the Canopy worker as a systemd service. Canopy stops the machine and forks
          workers from it until it expires.
        </Notice>
      ) : (
        <Notice>
          Save a clean Ubuntu snapshot with the Canopy worker service disabled. Keep secrets out of the snapshot.
        </Notice>
      )}
    </>
  );
}

// Keep a pending clipboard read and any pasted keys tied to the same endpoint.
function dockerCredentialScope(config: ui.PoolConfiguration) {
  const values = dockerFields(config).settings.map(({ key }) => config.settings[key]);

  return JSON.stringify([dockerHostMode(config), ...values]);
}

function resetDockerCredentials(config: ui.PoolConfiguration, original?: ui.PoolConfiguration) {
  config.credentials = {};
  config.storedCredentials =
    original && dockerCredentialScope(config) === dockerCredentialScope(original)
      ? [...original.storedCredentials]
      : [];
}

export function InfrastructureFields({ config, snapshot, original, update }: Props) {
  const { pool, storedCredentials } = config;
  const entry = configurationInfrastructure(config);
  const cloud = automaticCloud(pool);
  const docker = entry?.id === "docker" && snapshot.dockerHostsSupported;
  const fields = docker && !snapshot.dockerRemoteUnavailable ? dockerFields(config) : entry;
  const saved = storedCredentials.length > 0;
  const credentialKey = docker ? dockerCredentialScope(config) + !!config.credentials.caCertificate : entry?.id;

  function updatePool(change: (draft: ui.WorkerPool) => void) {
    update((draft) => {
      if (draft.pool) change(draft.pool);
    });
  }

  return (
    <>
      <InfrastructureChoice config={config} snapshot={snapshot} update={update} />
      {docker && <DockerHost config={config} original={original} snapshot={snapshot} update={update} />}
      {pool && entry && fields && (
        <Fragment key={cloud ? entry.id + "-automatic" : entry.id}>
          <SettingsGroup>
            {pool.driver === "boat" && (
              <BoatSetup
                pool={pool}
                original={original?.pool}
                supported={snapshot.adapters.includes("boat-fork")}
                update={updatePool}
              />
            )}
            {!automaticBoat(pool) && !cloud && (
              <PublicInput
                field={entry.image}
                value={pool.image}
                onChange={(image) => updatePool((p) => setManualImage(p, image))}
              />
            )}
            {entry.size && (
              <PublicInput
                field={entry.size}
                value={pool.size}
                onChange={(size) =>
                  updatePool((p) => {
                    p.size = size;
                  })
                }
              />
            )}
            {fields.settings.map((field) => (
              <PublicInput
                key={field.key}
                field={field}
                value={config.settings[field.key] ?? ""}
                onChange={(value) =>
                  update((draft) => {
                    if (draft.settings[field.key] === value) return;
                    draft.settings[field.key] = value;

                    if (docker) resetDockerCredentials(draft, original);
                  })
                }
              />
            ))}
          </SettingsGroup>
          <Resources entry={entry} pool={pool} update={updatePool} />
          {fields.credentials.length > 0 && (
            <SettingsGroup
              key={credentialKey}
              title="Credentials"
              description={saved ? "Leave saved credentials blank to keep them." : undefined}
            >
              {saved && fields.editHint && <Notice>{fields.editHint}</Notice>}
              {cloud && entry.cloud && <Notice>{entry.cloud.credentialHint}</Notice>}
              {automaticBoat(pool) && <Notice>Give the Boat API key account.read access to check plan limits.</Notice>}
              {docker && dockerHostMode(config) === "ssh" && <Notice>Use an unencrypted OpenSSH or PEM key.</Notice>}
              {fields.credentials.map((field) => (
                <PoolCredential
                  key={field.key}
                  field={field}
                  stored={storedCredentials.includes(field.key)}
                  value={config.credentials[field.key]}
                  onChange={(value) =>
                    update((draft) => {
                      if (docker && field.key === "caCertificate") {
                        resetDockerCredentials(draft, original);

                        if (value) draft.storedCredentials = [];
                      }

                      if (value === undefined) delete draft.credentials[field.key];
                      else draft.credentials[field.key] = value;
                    })
                  }
                />
              ))}
            </SettingsGroup>
          )}
        </Fragment>
      )}
    </>
  );
}

function PublicInput({
  field,
  value,
  onChange,
}: {
  field: PublicField;
  value: string;
  onChange: (value: string) => void;
}) {
  const [touched, setTouched] = useState(false);
  const error = touched && value && publicFieldError(field, value);

  return (
    <>
      <Field
        label={field.label}
        value={value}
        placeholder={field.example}
        inputMode={["port", "network", "account", "diskGiB"].includes(field.key) ? "numeric" : "text"}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        onChangeText={onChange}
        onBlur={() => setTouched(true)}
      />
      {field.key === "hostFingerprint" && (
        <Notice>Verify the SHA-256 fingerprint with the Docker host operator.</Notice>
      )}
      {error ? <Notice error>{error}</Notice> : null}
    </>
  );
}

function capacity({ cpus, memoryMb }: Pick<ui.WorkerPool, "cpus" | "memoryMb">) {
  return `${cpus.toLocaleString()} vCPUs · ${memoryMb.toLocaleString()} MiB`;
}

function Resources({
  entry,
  pool,
  update,
}: {
  entry: Infrastructure;
  pool: ui.WorkerPool;
  update: (change: (draft: ui.WorkerPool) => void) => void;
}) {
  return (
    <SettingsGroup
      title="Resources"
      description={entry.size ? "Match the CPU count and memory to the machine type." : undefined}
    >
      {pool.driver === "boat" ? (
        <SettingChoice
          compact
          title="Machine size"
          value={pool.size}
          options={boatSizes.map((size) => ({ ...size, description: capacity(size) }))}
          description={capacity(pool)}
          onChange={(size) => update((draft) => selectBoatSize(draft, size))}
        />
      ) : (
        <>
          <PoolNumber
            title="vCPUs"
            value={pool.cpus}
            onChange={(cpus) =>
              update((draft) => {
                draft.cpus = cpus;
              })
            }
          />
          <PoolNumber
            title="Memory (MiB)"
            value={pool.memoryMb}
            onChange={(memory) =>
              update((draft) => {
                draft.memoryMb = memory;
              })
            }
          />
        </>
      )}
      <PoolNumber
        decimal
        title={automaticCloud(pool) ? "Hourly estimate (USD)" : "Hourly rate (USD)"}
        description="At 0, Canopy can’t check worker costs against your budget."
        value={pool.hourlyUsd}
        onChange={(rate) =>
          update((draft) => {
            draft.hourlyUsd = rate;
          })
        }
      />
      {automaticCloud(pool) && <Notice>{cloudRateHint}</Notice>}
      {entry.id === "hetzner" && <Notice>Hetzner charges for stopped servers until you delete them.</Notice>}
      {automaticBoat(pool) && (
        <Notice>
          {boatSetupCost} On a Boat trial, choose Small or Default and set a runtime of up to 120 minutes.
        </Notice>
      )}
      {pool.driver !== "external" && !automaticBoat(pool) && (
        <SettingToggle
          title="Run setup after copying the project"
          description="Use the image’s setup script only with trusted projects."
          value={pool.runSetup}
          onChange={(enabled) =>
            update((draft) => {
              draft.runSetup = enabled;
            })
          }
        />
      )}
    </SettingsGroup>
  );
}
