import type { ui } from "@canopy/contracts";
import {
  automaticCloud,
  changeGateway,
  cloudConnectionHint,
  cloudNetworkHint,
  poolUsesTailscale,
  setConnectionMode,
} from "@canopy/domain/pool-editor";
import { Field, Notice } from "../../../ui/components";
import { SettingChoice, SettingsRow } from "../../settings/SettingsGroup";
import { PoolTailscale, TailscaleNetwork } from "../PoolTailscale";
import { automaticBoat, type PoolCatalog } from "../pools";
import type { Update } from "./steps";

interface Props {
  config: ui.PoolConfiguration;
  catalog: PoolCatalog;
  snapshot: ui.WorkerPoolsSnapshot;
  update: Update;
}

export function GatewayFields({ config, snapshot, catalog, update }: Props) {
  if (automaticCloud(config.pool))
    return (
      <SettingsRow title="Gateway connection" description={cloudConnectionHint}>
        <Notice>{cloudNetworkHint}</Notice>
      </SettingsRow>
    );

  if (!snapshot.adapters.includes("pool-tailscale"))
    return <DirectFields config={config} snapshot={snapshot} update={update} />;

  const mode = config.connectionMode || "direct";
  const tailscale = poolUsesTailscale(config, snapshot);
  const automatic = poolUsesTailscale({ ...config, connectionMode: "auto" }, snapshot) ? "Tailscale" : "Direct";

  return (
    <>
      <SettingChoice
        compact
        title="Connection"
        value={mode}
        description={mode === "auto" ? automatic : undefined}
        options={[
          { value: "auto", label: "Automatic", description: "Use " + automatic + " for this pool." },
          { value: "tailscale", label: "Tailscale", description: "Workers join automatically." },
          { value: "direct", label: "Direct", description: "Enter the gateway address yourself." },
        ]}
        onChange={(value) => {
          if (value !== mode) update((draft) => setConnectionMode(draft, value, snapshot));
        }}
      />
      {mode === "direct" ? (
        <DirectFields config={config} snapshot={snapshot} update={update} />
      ) : (
        <>
          <SettingsRow title="Gateway address" description={config.gatewayUrl || "Unavailable"} />
          {tailscale ? (
            <>
              {!config.gatewayUrl && <TailscaleNetwork catalog={catalog} />}
              {config.pool && !automaticBoat(config.pool) && (
                <Notice>
                  Include tailscale and tailscaled in the worker image alongside Canopy and the agent CLI.
                </Notice>
              )}
            </>
          ) : (
            !config.gatewayUrl && <Notice>Choose Direct to enter a gateway address.</Notice>
          )}
        </>
      )}
      <PoolTailscale catalog={catalog} />
    </>
  );
}

function DirectFields({ config, snapshot, update }: Omit<Props, "catalog">) {
  const { connectionDefaults } = snapshot;

  return (
    <>
      <SettingsRow title="Gateway address" description="Changing the HTTPS address resets the fingerprint.">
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
              changeGateway(draft, value, connectionDefaults);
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
    </>
  );
}
