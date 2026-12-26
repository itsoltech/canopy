import { useState } from "react";
import type { connectors, ui } from "@canopy/contracts";
import { useAppearance } from "../../state/appearance";
import { Button, Notice, Sheet } from "../../ui/components";
import { useForegroundInterval } from "../../ui/interval";
import { SettingsActions, SettingsGroup, SettingsRow } from "./SettingsGroup";
import { confirmAction, ResourceState, useSettingsResource } from "./resource";
import { SlackBotEditor } from "./SlackBotEditor";
import { SlackBotAuthorization } from "./SlackBotAuthorization";
import { disconnectDescription, messengerProvider, messengerStatus } from "./messenger-accounts";
import { DiscoveryHint } from "../explore/DiscoveryHint";

export function SlackBotSettings({
  users,
  onOpenAccounts,
}: {
  users: connectors.ConnectorAccount[];
  onOpenAccounts: () => void;
}) {
  const resource = useSettingsResource("ListMessengerAccounts", (api) => api.listMessengerAccounts({}));
  const { tipsEnabled } = useAppearance();
  const [editing, setEditing] = useState<ui.MessengerAccount | "new">();
  const [selectedId, select] = useState("");
  const { data, busy } = resource;
  useForegroundInterval(() => void resource.reload(), 30_000, !busy);
  const accounts = data?.accounts.filter((entry) => messengerProvider(entry) === "slack");
  const selected = accounts?.find((entry) => entry.id === selectedId);
  const linked = users.find((entry) => !!selected && entry.id === selected.connectorAccountId);

  const available = users.filter(
    (user) =>
      ["connected", "error"].includes(user.status) &&
      !data?.accounts.some((entry) => entry.connectorAccountId === user.id),
  );

  function edit(account: ui.MessengerAccount | "new") {
    select("");
    setEditing(account);
  }

  return (
    <ResourceState resource={resource}>
      {accounts && !selected && !editing && (
        <DiscoveryHint
          stage={2}
          text={
            accounts.length
              ? "Open a Slack Bot account to check its connection."
              : "Choose Connect Slack Bot to review the Slack app setup."
          }
        />
      )}
      <SettingsGroup
        title="Slack Bot accounts"
        description={
          tipsEnabled
            ? "Your bot replies under its own name. For channel summaries as yourself, use Slack User in Tool accounts."
            : "Your bot replies under its own name. To read channels as yourself, use Slack User in Tool accounts."
        }
        actions={<Button title="Connect Slack Bot" size="sm" disabled={!data} onPress={() => edit("new")} />}
      >
        {accounts?.map((account) => (
          <SettingsRow
            key={account.id}
            title={account.name}
            description={messengerStatus(account)}
            onPress={() => select(account.id)}
          />
        ))}
        {accounts && !accounts.length && (
          <SettingsRow
            title="No Slack Bot accounts connected"
            description={
              tipsEnabled
                ? "After connecting, open Messengers in your bot’s settings. Choose Add route to decide who can message it."
                : undefined
            }
          />
        )}
      </SettingsGroup>
      <Sheet title={selected?.name ?? "Slack Bot"} visible={!!selected} onClose={() => select("")}>
        {selected && (
          <SlackAccountActions
            selected={selected}
            linked={linked}
            canLink={!!available.length}
            edit={edit}
            onOpenAccounts={onOpenAccounts}
            close={() => select("")}
            resource={resource}
          />
        )}
      </Sheet>
      {editing && data && (
        <SlackBotEditor
          key={editing === "new" ? "new" : editing.id}
          account={editing === "new" ? undefined : editing}
          catalog={data}
          users={available}
          linked={editing === "new" ? undefined : users.find((user) => user.id === editing.connectorAccountId)}
          onClose={() => setEditing(undefined)}
          onSaved={(account) => {
            setEditing(undefined);
            select(account.id);
          }}
        />
      )}
    </ResourceState>
  );
}

function SlackAccountHint({
  account,
  needsUser,
  orphaned,
  linked,
}: {
  account: ui.MessengerAccount;
  needsUser: boolean;
  orphaned: boolean;
  linked: boolean;
}) {
  if (needsUser) return <DiscoveryHint stage={2} text="Open Tool accounts to connect or restore Slack User." />;

  if (orphaned) return <DiscoveryHint stage={2} text="Choose Link Slack User and check the app and workspace." />;

  if (account.enabled && account.status === "connected")
    return (
      <DiscoveryHint
        stage={3}
        text="Open Messengers in your bot’s settings. Choose Add route or edit the existing Slack route."
      />
    );

  if (account.status === "needs_authorization" && linked)
    return <DiscoveryHint stage={2} text="Choose Authorize Slack Bot and review the permissions in Slack." />;

  if (["error", "needs_reconnect", "disconnected"].includes(account.status))
    return linked ? <DiscoveryHint stage={2} text="Choose Reconnect Slack Bot to review access in Slack." /> : null;

  if (!account.enabled)
    return <DiscoveryHint stage={2} text="Choose Resume messages when you want to receive messages again." />;

  return <DiscoveryHint stage={2} text="Return to the list to check when this account connects." />;
}

function SlackAccountActions({
  selected,
  linked,
  canLink,
  edit,
  onOpenAccounts,
  close,
  resource,
}: {
  selected: ui.MessengerAccount;
  linked?: connectors.ConnectorAccount;
  canLink: boolean;
  edit: (account: ui.MessengerAccount) => void;
  onOpenAccounts: () => void;
  close: () => void;
  resource: ReturnType<typeof useSettingsResource<ui.ListMessengerAccountsResponse>>;
}) {
  const { busy } = resource;
  const orphaned = !!selected.requiresSlackUser && !linked;
  const unavailable = linked && ["disconnected", "needs_reconnect"].includes(linked.status);
  const needsUser = !!unavailable || (orphaned && !canLink);

  return (
    <>
      <SlackAccountHint account={selected} needsUser={needsUser} orphaned={orphaned} linked={!!linked} />
      {orphaned && (
        <Notice>Link a Slack User account from the same app and workspace to restore these message routes.</Notice>
      )}
      {unavailable && <Notice>Reconnect {linked.name} under Tool accounts, then authorize Slack Bot again.</Notice>}
      {needsUser && (
        <Button
          title="Open Tool accounts"
          disabled={busy}
          onPress={() => {
            close();
            onOpenAccounts();
          }}
        />
      )}
      {!linked && !orphaned && ["error", "needs_reconnect", "disconnected"].includes(selected.status) && (
        <Notice>Slack Bot can’t receive messages. Check your Slack app, then update the tokens in Edit account.</Notice>
      )}
      {linked && !unavailable && (
        <SlackBotAuthorization key={selected.id} account={selected} user={linked} onChanged={resource.reload} />
      )}
      {resource.error && <Notice error>{resource.error}</Notice>}
      <SettingsActions>
        <Button
          title={orphaned ? "Link Slack User" : "Edit account"}
          disabled={busy || (orphaned && !canLink)}
          onPress={() => edit(selected)}
        />
        {(!orphaned || selected.enabled) && (
          <Button
            title={selected.enabled ? "Pause messages" : "Resume messages"}
            disabled={busy || (!selected.enabled && (!!unavailable || selected.status === "needs_authorization"))}
            onPress={() =>
              void resource.run((api) =>
                api.saveMessengerAccount({ id: selected.id, name: selected.name, enabled: !selected.enabled }),
              )
            }
          />
        )}
        <Button
          title="Disconnect Slack Bot"
          variant="danger"
          disabled={busy}
          onPress={() =>
            confirmAction(
              "Disconnect Slack Bot",
              disconnectDescription,
              () =>
                void resource
                  .run((api) => api.deleteMessengerAccount({ accountId: selected.id }))
                  .then((saved) => {
                    if (saved) close();
                  }),
            )
          }
        />
      </SettingsActions>
    </>
  );
}
