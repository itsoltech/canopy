import { useState } from "react";
import { Text, View } from "react-native";
import type { bots, ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { styles, useColors } from "../../ui/theme";
import { useComputerHome } from "../computers/presence";
import { messengerStatus } from "../settings/messenger-accounts";
import { useOpenSettingsSection } from "../settings/navigation";
import { useSettingsResource } from "../settings/resource";
import { BotMessengersEditor, type RouteSelection } from "./BotMessengersEditor";
import { acceptsRoutes, checkCurrentRoute, routeFailure, saveRoute, serviceFor } from "./messenger-routes";

interface Props {
  bot: bots.Bot;
  disabled?: boolean;
  onClose?: () => void;
}

const required = [
  "ListMessengerAccounts",
  "ListBotMessengerRoutes",
  "SaveBotMessengerRoute",
  "DeleteBotMessengerRoute",
];

function LinkedMessengers({ nodeId }: { nodeId: string }) {
  const home = useComputerHome(nodeId);

  return <Notice>Manage messenger accounts and routes on {home.name}.</Notice>;
}

export function BotMessengers(props: Props) {
  const { bot } = props;

  if (bot.nodeId) return <LinkedMessengers nodeId={bot.nodeId} />;

  return <LocalMessengers key={bot.id} {...props} />;
}

function LocalMessengers(props: Props) {
  const capabilities = useSettingsResource("GetClientCapabilities", (api, signal) =>
    api.getClientCapabilities({}, { signal }),
  );

  if (!capabilities.data) {
    if (capabilities.error) return <Retry onPress={() => void capabilities.reload().catch(() => undefined)} />;

    return <Notice>Loading messengers…</Notice>;
  }

  const { methods } = capabilities.data;

  if (!required.every((method) => methods.includes(method)))
    return <Notice>Update Canopy on the gateway to manage message routes.</Notice>;

  return <RouteList {...props} directory={methods.includes("ManageDiscordAccess")} />;
}

function Retry({ onPress }: { onPress: () => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Notice error>Canopy couldn’t load messengers. Check your connection.</Notice>
      <Button title="Retry" onPress={onPress} />
    </View>
  );
}

function useMessageRoutes(bot: bots.Bot, disabled: boolean) {
  const { online } = useSession();
  const [editor, edit] = useState<RouteSelection>();
  const [removeError, setRemoveError] = useState("");

  const catalog = useSettingsResource("ListMessengerAccounts", (api, signal) =>
    api.listMessengerAccounts({}, { signal }),
  );

  const listing = useSettingsResource("ListBotMessengerRoutes:" + bot.id, (api, signal) =>
    api.listBotMessengerRoutes({ botId: bot.id }, { signal }),
  );

  const failed = !!(catalog.error || listing.error);
  const loading = catalog.loading || listing.loading;
  const blocked = disabled || !online || failed || loading || listing.busy;

  function refresh() {
    setRemoveError("");
    void Promise.allSettled([catalog.reload(), listing.reload()]);
  }

  function remove(route: ui.BotMessengerRoute, name: string) {
    if (blocked) return;
    confirm({
      title: "Remove route?",
      description: "This bot stops receiving messages through “" + name + "”. Other bots keep their routes.",
      confirm: "Remove route",
      action: () => {
        setRemoveError("");
        void listing.run(
          async (api) => {
            await checkCurrentRoute(api, route);

            return api.deleteBotMessengerRoute({ routeId: route.id });
          },
          "Message route removed.",
          () => setRemoveError("Canopy couldn’t confirm removal. Refresh the list before trying again."),
        );
      },
    });
  }

  async function save(route: ui.BotMessengerRoute, account: ui.MessengerAccount) {
    if (blocked || !editor || bot.archived)
      return "Canopy couldn’t save this route. Check the connection and try again.";
    setRemoveError("");
    let error = "Canopy couldn’t confirm the change. Check the connection and try again.";

    const saved = await listing.run(
      (api) => saveRoute(api, route, account, editor.route),
      "Message route saved.",
      (cause) => {
        error = routeFailure(cause);
      },
    );

    if (saved) {
      edit(undefined);

      return "";
    }

    return error;
  }

  return { catalog, listing, failed, loading, blocked, editor, edit, refresh, remove, removeError, save, online };
}

function RouteList({ bot, disabled = false, onClose, directory }: Props & { directory: boolean }) {
  const openSettings = useOpenSettingsSection();

  const { catalog, listing, failed, loading, blocked, editor, edit, refresh, remove, removeError, save, online } =
    useMessageRoutes(bot, disabled);

  if (!catalog.data || !listing.data)
    return failed ? <Retry onPress={refresh} /> : <Notice>Loading messengers…</Notice>;

  const { accounts } = catalog.data;
  const { routes } = listing.data;

  const available = accounts.filter(
    (account) => acceptsRoutes(account) && !routes.some((route) => route.accountId === account.id),
  );

  return (
    <View style={{ gap: 12 }}>
      {failed && <Retry onPress={refresh} />}
      {removeError ? <Notice error>{removeError}</Notice> : listing.message ? <Notice>{listing.message}</Notice> : null}
      {bot.archived && <Notice>Unarchive this bot to add or edit message routes.</Notice>}
      {routes.map((route) => {
        const account = accounts.find((item) => item.id === route.accountId);

        return (
          <RouteRow
            key={route.id}
            route={route}
            account={account}
            disabled={blocked}
            onEdit={account && !bot.archived && serviceFor(account) ? () => edit({ account, route }) : undefined}
            onRemove={() => remove(route, account?.name || "Messenger account")}
          />
        );
      })}
      {!routes.length && !bot.archived && <NoRoutes available={!!available.length} hasAccounts={!!accounts.length} />}
      {!bot.archived && !!available.length && (
        <Button
          title="Add route"
          disabled={blocked}
          onPress={() => {
            const account = available[0];

            if (account) edit({ account, choices: available });
          }}
        />
      )}
      {onClose && (
        <Button
          title="Manage messenger accounts"
          multiline
          disabled={disabled || listing.busy}
          onPress={() => {
            onClose();
            openSettings("connectors", { topic: "messaging" });
          }}
        />
      )}
      {!failed && !!accounts.length && (
        <Button
          title="Refresh status"
          variant="text"
          busy={loading}
          disabled={disabled || !online || listing.busy}
          onPress={refresh}
        />
      )}
      {editor && (
        <BotMessengersEditor
          selection={editor}
          botId={bot.id}
          onSave={save}
          onClose={() => edit(undefined)}
          busy={listing.busy}
          disabled={blocked || bot.archived}
          offline={!online}
          directory={directory && listing.data.discordAccessAvailable}
        />
      )}
    </View>
  );
}

function NoRoutes({ available, hasAccounts }: { available: boolean; hasAccounts: boolean }) {
  const c = useColors();

  return (
    <View style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
        No message routes yet
      </Text>
      <Text style={[styles.meta, { color: c.muted }]}>
        {available
          ? "Choose who can message this bot and where it replies."
          : hasAccounts
            ? "Resume or reconnect a messenger account to add a route."
            : "Connect a Slack Bot, Telegram Bot or Discord Bot in Settings → Connectors → Messaging."}
      </Text>
    </View>
  );
}

function RouteRow({
  route,
  account,
  disabled,
  onEdit,
  onRemove,
}: {
  route: ui.BotMessengerRoute;
  account: ui.MessengerAccount | undefined;
  disabled: boolean;
  onEdit: (() => void) | undefined;
  onRemove: () => void;
}) {
  const c = useColors();
  const service = account && serviceFor(account);
  const name = account?.name || "Messenger account";
  const receives = route.directMessages || route.mentions || route.observe;

  const delivery = receives
    ? route.delivery === "reply"
      ? "Reply in " + (service?.name ?? "the original chat")
      : "Notify in Canopy"
    : route.channelContext
      ? "Channel context only"
      : "History only";

  return (
    <View style={{ gap: 8, paddingBottom: 12, borderBottomWidth: 1, borderColor: c.line }}>
      <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
        {name}
      </Text>
      <Text style={[styles.meta, { color: c.muted }]}>
        {account ? messengerStatus(account) : "Account unavailable"} · {delivery}
      </Text>
      {route.observe && <Text style={[styles.meta, { color: c.muted }]}>Channel monitoring on</Text>}
      <Text selectable style={[styles.meta, { color: c.text }]}>
        Allowed authors · {route.userIds.join(", ")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {onEdit && <Button title="Edit route" label={"Edit route for " + name} disabled={disabled} onPress={onEdit} />}
        <Button
          title="Remove route"
          label={"Remove route for " + name}
          variant="danger"
          disabled={disabled}
          onPress={onRemove}
        />
      </View>
    </View>
  );
}
