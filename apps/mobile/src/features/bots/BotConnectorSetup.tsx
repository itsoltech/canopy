import { memo, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { connectors } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { Button, Notice, Sheet } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { Swap } from "../../ui/MotionViews";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { ConnectionError, useConnectors } from "../connectors/Connectors";
import type { SettingsApi } from "../settings/resource";
import { ConnectorForm } from "../settings/ConnectorForm";
import { ChatCard } from "./ChatCard";

type CardProps = {
  botId: string;
  accountId: string;
  disabled: boolean;
  onSetup: (account: connectors.ConnectorAccount) => void;
};

function resolveAccount(list: connectors.ListConnectorsResponse, botId: string, accountId: string) {
  const account = list.accounts.find((entry) => entry.id === accountId);

  if (!account || !(account.allBots || account.botIds.includes(botId))) return;
  const type = list.types.find((entry) => entry.id === account.connectorType);

  if (!type?.authKinds.includes(account.authKind) || !account.url) return;

  return { account, type };
}

function authAction(account: connectors.ConnectorAccount) {
  if (account.status !== "needs_reconnect" && account.status !== "disconnected" && account.status !== "error") return;

  if (account.authKind === "oauth") return "Sign in";

  if (account.authKind === "headers") return "Add token";
}

function ConnectorIdentity({
  account,
  type,
  selectable = false,
}: {
  selectable?: boolean;
  account: connectors.ConnectorAccount;
  type: connectors.ConnectorType;
}) {
  const c = useColors();
  const t = useTypography();

  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <View style={{ height: t.body.lineHeight, justifyContent: "center" }}>
          <Icon name="link" color={c.muted} />
        </View>
        <Text style={[t.body, weightedFont(t.body.fontFamily, "semibold"), { flex: 1, color: c.text }]}>
          {type.name} · {account.name}
        </Text>
      </View>
      <Text selectable={selectable} style={[t.small, { color: c.soft }]}>
        {account.url}
      </Text>
    </View>
  );
}

export const BotConnectorCard = memo(function BotConnectorCard(props: CardProps) {
  // A linked chat carries an account ID from another home. Never look it up on this pairing.
  return (
    <ChatCard>
      {!props.botId || splitId(props.accountId).node ? (
        <Notice>Open this chat on the bot’s computer to connect the account.</Notice>
      ) : (
        <LocalConnector {...props} />
      )}
    </ChatCard>
  );
});

function LocalConnector({ botId, accountId, disabled, onSetup }: CardProps) {
  const { list, error, reload, stale } = useConnectors(undefined, botId);

  if (error)
    return (
      <>
        <Notice error>{error}</Notice>
        <Button size="sm" title="Retry" disabled={disabled} onPress={() => void reload().catch(() => {})} />
      </>
    );

  if (!list) return <Notice>Checking account…</Notice>;
  const target = resolveAccount(list, botId, accountId);

  if (!target) return <Notice>This account is unavailable to the bot. Check Settings → Connectors.</Notice>;
  const { type, account } = target;
  const action = authAction(account);

  return (
    <>
      <ConnectorIdentity type={type} account={account} />
      {account.status === "error" &&
        (account.error ? (
          <ConnectionError error={account.error} />
        ) : (
          <Notice error>Connection failed. Check the account in Settings → Connectors.</Notice>
        ))}
      <Swap value={account.status} style={{ minHeight: 32, justifyContent: "center" }}>
        {action ? (
          <Button size="sm" title={action} disabled={disabled || stale} onPress={() => onSetup(account)} />
        ) : (
          <Notice>
            {account.status === "connected" ? "Connected" : "Check this account in Settings → Connectors."}
          </Notice>
        )}
      </Swap>
    </>
  );
}

/** Keep the OAuth binding and masked input outside the virtualized feed, including during a browser round trip. */
export function BotConnectorSheet({
  botId,
  account,
  disabled,
  onClose,
}: {
  botId: string;
  account: connectors.ConnectorAccount;
  disabled: boolean;
  onClose: () => void;
}) {
  const { list, error, reload, stale } = useConnectors(undefined, botId);
  const lifetime = useRef<AbortController | null>(null);
  const [test, setTest] = useState<"running" | "failed">();

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;

    return () => controller.abort();
  }, []);

  async function checkCredentials(api: SettingsApi, saved: connectors.ConnectorAccount) {
    setTest("running");

    try {
      if (saved.id !== account.id || saved.url !== account.url || !(saved.allBots || saved.botIds.includes(botId)))
        throw new Error("Connector access changed");

      const result = await api.testConnector({ accountId: saved.id });

      if (result.account?.id !== saved.id) throw new Error("Missing connector test result");
    } catch (cause) {
      setTest("failed");

      throw cause;
    }
  }

  const target = list && resolveAccount(list, botId, account.id);
  const action = authAction(account);

  const matches = (entry: connectors.ConnectorAccount) =>
    entry.revision === account.revision && entry.url === account.url && authAction(entry) === action;

  const shared =
    account.allBots ||
    account.botIds.length > 1 ||
    account.allProjects ||
    account.projectIds.length > 0 ||
    account.noProject;

  return (
    <Sheet title={action ?? "Connect account"} visible onClose={onClose}>
      {test === "running" ? (
        <Notice>Testing connection…</Notice>
      ) : test === "failed" ? (
        <Notice error>Canopy could not test the saved credentials. Retry the test in Settings → Connectors.</Notice>
      ) : target && matches(target.account) && action ? (
        <>
          <ConnectorIdentity type={target.type} account={account} selectable />
          <Notice>
            {shared
              ? "Other bots or threads also have access to this account."
              : "This bot can use the account once you connect it."}
          </Notice>
          {account.authKind === "headers" && account.headerNames.length > 0 && (
            <Notice>Adding a token replaces the saved token and headers.</Notice>
          )}
          <ConnectorForm
            type={target.type}
            account={account}
            setup={{
              botId,
              disabled: disabled || stale || !!error,
              test: checkCredentials,
              verify: async (api) => {
                const signal = lifetime.current?.signal;

                if (!signal || signal.aborted) throw new Error("Connector setup closed");
                const fresh = resolveAccount(await api.listConnectors({ botId }, { signal }), botId, account.id);
                signal.throwIfAborted();

                if (!fresh || !matches(fresh.account) || fresh.type.oauthAppSet !== target.type.oauthAppSet)
                  throw new Error("Connector access changed");
              },
            }}
            onSaved={() => {
              if (lifetime.current && !lifetime.current.signal.aborted) onClose();

              if (account.authKind === "oauth") void reload().catch(() => {});
            }}
          />
        </>
      ) : (
        <Notice>
          {target?.account.status === "connected"
            ? "Connected"
            : "This account changed. Close this form and check the account in the chat."}
        </Notice>
      )}
    </Sheet>
  );
}
