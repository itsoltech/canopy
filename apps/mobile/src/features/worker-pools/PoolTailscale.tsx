import { useState } from "react";
import { Alert, Linking } from "react-native";
import { tailscaleAdmin, tailscaleCredential, validTailscaleSecret } from "@canopy/domain/pool-editor";
import { Button, Notice, Sheet } from "../../ui/components";
import { confirmAction, useSettingsAction, workersFollowStream } from "../settings/resource";
import { SettingsGroup, SettingsRow } from "../settings/SettingsGroup";
import { PoolCredential } from "./editor/PoolCredential";
import { poolFailure } from "./editor/steps";
import type { PoolCatalog } from "./pools";

export function PoolTailscale({ catalog }: { catalog: PoolCatalog }) {
  const [editor, setEditor] = useState<{ revision: string }>();
  const { data } = catalog.snapshot;

  if (!data?.adapters.includes("pool-tailscale")) return null;
  const revision = data.connectionDefaults?.tailscaleRevision ?? "";

  return (
    <>
      <SettingsRow
        title={revision ? "Manage Tailscale" : "Set up Tailscale"}
        description={
          revision ? "Your worker pools share a saved OAuth client." : "Use one OAuth client for all your worker pools."
        }
        onPress={() => setEditor({ revision })}
      />
      <Sheet title="Tailscale for worker pools" visible={!!editor} onClose={() => setEditor(undefined)}>
        {editor &&
          (editor.revision === revision ? (
            <TailscaleForm
              catalog={catalog}
              revision={revision}
              close={() => setEditor((current) => (current === editor ? undefined : current))}
            />
          ) : (
            <Notice error>Tailscale settings changed. Close this sheet and reopen it.</Notice>
          ))}
      </Sheet>
    </>
  );
}

export function TailscaleNetwork({ catalog }: { catalog: PoolCatalog }) {
  return (
    <>
      <Notice>Connect the gateway to Tailscale. Allow Tailscale in Settings → Network access.</Notice>
      <Button
        title="Refresh pools"
        size="sm"
        disabled={!catalog.live}
        busy={catalog.snapshot.loading}
        onPress={catalog.refresh}
      />
    </>
  );
}

function TailscaleForm({ catalog, revision, close }: { catalog: PoolCatalog; revision: string; close: () => void }) {
  const [secret, setSecret] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const action = useSettingsAction({ ...workersFollowStream, describeFailure: poolFailure });
  const blocked = !catalog.live || !!catalog.snapshot.error || action.busy;
  const clientSecret = secret?.trim() ?? "";
  const valid = validTailscaleSecret(clientSecret);

  async function submit(remove: boolean) {
    if (blocked || (!remove && !valid)) return;
    setRemoving(remove);

    const result = await action.run((api) =>
      api.savePoolTailscale({ revision, clientSecret: remove ? "" : clientSecret, remove }, { timeoutMs: 40_000 }),
    );

    if (result) {
      setSecret(undefined);
      catalog.saved(result);
      close();
    } else catalog.refresh();
  }

  return (
    <>
      <Notice>
        The gateway checks and saves the secret for all your pools that use Tailscale. Workers join your network
        automatically with tag:canopy-worker.
      </Notice>
      <SettingsGroup>
        <SettingsRow
          title="Create an OAuth client in Tailscale"
          description="Give it write access to auth_keys for tag:canopy-worker."
        >
          <Notice>Limit this tag to the gateway port in your Tailscale access rules.</Notice>
          <Button
            title="Open Tailscale admin console"
            multiline
            size="sm"
            onPress={() =>
              void Linking.openURL(tailscaleAdmin).catch(() =>
                Alert.alert("Couldn’t open Tailscale", "Check your browser and try again."),
              )
            }
          />
        </SettingsRow>
        <PoolCredential
          field={tailscaleCredential}
          stored={!!revision}
          value={secret}
          onChange={setSecret}
          disabled={action.busy}
        />
      </SettingsGroup>
      {secret && !valid && <Notice error>Enter an OAuth client secret starting with “tskey-client-”.</Notice>}
      {!catalog.snapshot.error && !catalog.snapshot.data?.connectionDefaults?.tailscaleUrl && (
        <TailscaleNetwork catalog={catalog} />
      )}
      {!catalog.live && <Notice>Reconnect to this gateway to save changes.</Notice>}
      {catalog.snapshot.error && (
        <>
          <Notice error>Couldn’t refresh worker pools. Check the connection and retry.</Notice>
          <Button title="Retry" busy={catalog.snapshot.loading} onPress={catalog.refresh} />
        </>
      )}
      {action.inlineError && <Notice error>{action.inlineError}</Notice>}
      <Button
        title={revision ? "Check and replace secret" : "Check and save"}
        multiline
        variant="primary"
        disabled={blocked || !valid}
        busy={action.busy && !removing}
        onPress={() => void submit(false)}
      />
      {!!revision && (
        <Button
          title="Remove secret"
          variant="danger"
          disabled={blocked}
          busy={action.busy && removing}
          onPress={() =>
            confirmAction(
              "Remove secret",
              "Canopy deletes the shared secret from the gateway. The OAuth client stays in Tailscale.",
              () => void submit(true),
            )
          }
        />
      )}
    </>
  );
}
