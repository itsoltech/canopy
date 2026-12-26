import { useRef, useState } from "react";
import type { connectors } from "@canopy/contracts";
import { useLocalSearchParams } from "expo-router";
import { Button, Notice, Sheet } from "../../ui/components";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsTopics } from "./SettingsTopics";
import { ResourceState, useSettingsResource } from "./resource";
import { useSetupTask } from "./ConnectorTask";
import { ConnectorEmpty, ConnectorOptions } from "./ConnectorOptions";
import { ConfigNoticesFor } from "./ConfigNoticesFor";
import { SlackBotSettings } from "./SlackBotSettings";
import { MessengerTokenBots } from "./MessengerTokenBots";
import { useAppearance } from "../../state/appearance";
import { ConnectorForm } from "./ConnectorForm";
import { ConnectorAccountRow } from "./ConnectorAccountRow";
import { ConnectorAccountDetails } from "./ConnectorAccountDetails";
import { SettingsSkeletonRows } from "./SettingsSkeleton";
import { useForegroundInterval } from "../../ui/interval";

export function ConnectorSettings() {
  const picker = useRef<{ selectTopic(id: string): void }>(null);
  const { topic } = useLocalSearchParams<{ topic?: string }>();
  const { botsEnabled } = useAppearance();

  const capabilities = useSettingsResource(
    "GetClientCapabilities",
    (api) => api.getClientCapabilities({}),
    botsEnabled,
  );

  const resource = useSettingsResource("ListConnectors", (api) => api.listConnectors({}));
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<{ type: connectors.ConnectorType; account?: connectors.ConnectorAccount }>();
  const [selected, setSelected] = useState<{ id: string; view: "actions" | "access" }>();

  const accounts = resource.data?.accounts.filter((entry) => entry.connectorType !== "github_repository");
  const account = accounts?.find((entry) => entry.id === selected?.id);
  const type = resource.data?.types.find((entry) => entry.id === account?.connectorType);
  const messaging = botsEnabled && capabilities.data?.methods.includes("ListMessengerAccounts");
  const needsMessaging = topic === "messaging" && !messaging && (!botsEnabled || !capabilities.initialLoading);

  return (
    <ResourceState resource={resource}>
      <ConfigNoticesFor
        match={(notice) => notice.kind === "connector" || notice.kind === "oauth_app"}
        onChanged={resource.reload}
      />
      {!!notice && <Notice>{notice}</Notice>}
      {needsMessaging &&
        (botsEnabled && capabilities.error ? (
          <>
            <Notice error>Canopy couldn’t check messaging support. Check the gateway connection and retry.</Notice>
            <Button title="Retry" onPress={() => void capabilities.reload()} />
          </>
        ) : (
          <Notice>
            {botsEnabled
              ? "Update Canopy on the gateway to connect a Slack Bot."
              : "Turn on Bots in Settings to connect a Slack Bot."}
          </Notice>
        ))}
      <SettingsTopics
        ref={picker}
        defaultTopic={topic}
        topics={[
          {
            id: "accounts",
            label: "Tool accounts",
            content: (
              <>
                <ConnectorOptions
                  types={resource.data?.types ?? []}
                  accounts={accounts ?? []}
                  onAdd={(type) => setEditing({ type })}
                  onMessaging={messaging ? () => picker.current?.selectTopic("messaging") : undefined}
                />
                <ToolAccounts data={resource.data} accounts={accounts} onSelect={setSelected} />
              </>
            ),
          },
          {
            id: "messaging",
            label: "Messaging",
            hidden: !messaging || !resource.data,
            content: resource.data && (
              <>
                <SlackBotSettings
                  users={resource.data.accounts.filter((entry) => entry.connectorType === "slack")}
                  onOpenAccounts={() => picker.current?.selectTopic("accounts")}
                />
                <MessengerTokenBots provider="telegram" />
                <MessengerTokenBots provider="discord" />
              </>
            ),
          },
        ]}
      />
      {account && type && selected && (
        <ConnectorAccountDetails
          key={account.id}
          account={account}
          type={type}
          initialView={selected.view}
          onClose={() => setSelected(undefined)}
          onChanged={resource.reload}
          onReconnect={() => {
            setSelected(undefined);
            setEditing({ type, account });
          }}
        />
      )}
      <Sheet
        title={
          editing?.account ? "Reconnect account" : editing?.type.id === "slack" ? "Connect Slack User" : "Add account"
        }
        visible={!!editing}
        onClose={() => setEditing(undefined)}
      >
        {editing && (
          <ConnectorForm
            type={resource.data?.types.find((entry) => entry.id === editing.type.id) ?? editing.type}
            account={editing.account}
            onSaved={(alreadyConnected) => {
              setNotice(alreadyConnected ? "Already connected." : "Account connected.");
              setEditing(undefined);
              void resource.reload();
            }}
          />
        )}
      </Sheet>
    </ResourceState>
  );
}

function ToolAccounts({
  data,
  accounts,
  onSelect,
}: {
  data?: connectors.ListConnectorsResponse;
  accounts?: connectors.ConnectorAccount[];
  onSelect: (selected: { id: string; view: "actions" | "access" }) => void;
}) {
  const task = useSetupTask();
  const [now, setNow] = useState(Date.now);
  useForegroundInterval(() => setNow(Date.now()), 30_000);

  return (
    <SettingsGroup
      title="Tool accounts"
      description={
        task && accounts?.length ? "Open an account to check access for your project or No project." : undefined
      }
    >
      <SettingsSkeletonRows controls />
      {accounts?.map((entry) => (
        <ConnectorAccountRow
          key={entry.id}
          account={entry}
          now={now}
          provider={data?.types.find((provider) => provider.id === entry.connectorType)?.name ?? entry.connectorType}
          onPress={() => onSelect({ id: entry.id, view: "access" })}
          onActions={() => onSelect({ id: entry.id, view: "actions" })}
        />
      ))}
      {accounts && !accounts.length && <ConnectorEmpty types={data?.types ?? []} />}
    </SettingsGroup>
  );
}
