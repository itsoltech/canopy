import { create, equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { messengerProvider } from "../settings/messenger-accounts";
import type { SettingsApi } from "../settings/resource";

const services = {
  slack: {
    name: "Slack",
    author: /^[UW][A-Z0-9]{1,79}$/,
    channel: /^[CG][A-Z0-9]{1,79}$/,
    authorExample: "U0123456789, U9876543210",
    channelExample: "C0123456789, G9876543210",
    authors: "Only these Slack members can start a turn. Separate their member IDs with commas.",
    channels: "Invite the Slack app to each channel. Separate channel IDs with commas.",
  },
  telegram: {
    name: "Telegram",
    author: /^-?[1-9]\d{0,19}$/,
    channel: /^-\d{1,20}$/,
    authorExample: "123456789, -1001234567890",
    channelExample: "-1001234567890",
    authors: "Enter user IDs or a channel’s negative ID for its posts. Separate IDs with commas.",
    channels: "To read history only, enter group or channel IDs and turn off all message options.",
  },
  discord: {
    name: "Discord",
    author: /^\d{17,20}$/,
    channel: /^\d{17,20}$/,
    authorExample: "123456789012345678",
    channelExample: "987654321098765432",
    authors: "Only these Discord users can start a turn. Separate user IDs with commas.",
    channels: "Separate channel IDs with commas. Threads follow their channel.",
  },
};

export function serviceFor(account: ui.MessengerAccount) {
  const provider = messengerProvider(account);

  return provider === "slack" || provider === "telegram" || provider === "discord" ? services[provider] : undefined;
}

export function acceptsRoutes(account: ui.MessengerAccount) {
  return account.enabled && ["connected", "connecting", "retrying"].includes(account.status) && !!serviceFor(account);
}

export function splitIds(text: string) {
  return [
    ...new Set(
      text
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
}

export function initialDraft(route?: ui.BotMessengerRoute) {
  return {
    users: route?.userIds.join(", ") ?? "",
    channels: route?.channelIds.join(", ") ?? "",
    directMessages: route?.directMessages ?? true,
    mentions: route?.mentions ?? true,
    observe: route?.observe ?? false,
    delivery: route?.delivery ?? "reply",
    instructions: route?.instructions ?? "",
  };
}

export type RouteDraft = ReturnType<typeof initialDraft>;

export function prepareRoute(
  botId: string,
  account: ui.MessengerAccount,
  previous: ui.BotMessengerRoute | undefined,
  draft: RouteDraft,
): { error: string } | { route: ui.BotMessengerRoute } {
  const service = serviceFor(account);

  if (!service || (previous && (previous.accountId !== account.id || previous.botId !== botId)))
    return { error: "This account changed. Close the form and refresh the list." };

  const { users, channels, ...settings } = draft;
  const userIds = splitIds(users);
  const channelIds = splitIds(channels);

  if (userIds.length > 100 || channelIds.length > 100)
    return { error: "Use up to 100 author IDs and 100 channel IDs per route." };

  if (!userIds.length) return { error: "Add at least 1 " + service.name + " ID to the allowed authors." };

  if (userIds.some((id) => !service.author.test(id)))
    return { error: "Check each " + service.name + " author ID and separate the IDs with commas." };

  if (channelIds.some((id) => !service.channel.test(id)))
    return { error: "Check the " + service.name + " channel IDs and separate them with commas." };

  if (!channelIds.length && (draft.mentions || draft.observe))
    return { error: "Add channel IDs or turn off mentions and monitoring for direct messages only." };

  if (!draft.mentions && !draft.observe && !draft.directMessages) {
    // A Slack route set up through a private bot conversation can collect context without starting turns.
    const contextOnly =
      service === services.slack &&
      previous?.channelContext &&
      !previous.mentions &&
      !previous.observe &&
      !previous.directMessages;

    if (service !== services.telegram && !contextOnly)
      return { error: "Choose at least 1 kind of message to receive." };

    if (!channelIds.length) return { error: "Add a group or channel ID to read its messages." };
  }

  if (draft.delivery !== "reply" && draft.delivery !== "notify")
    return { error: "Choose where the bot sends its replies." };

  // Omit channelContext so the gateway retains the route’s existing setting.
  return {
    route: create(ui.BotMessengerRouteSchema, {
      id: previous?.id ?? "",
      botId,
      accountId: account.id,
      channelIds,
      userIds,
      ...settings,
    }),
  };
}

class ChangedRoute extends Error {}

// A bot or another device can change the allowed senders while this form is open.
export async function checkCurrentRoute(api: SettingsApi, previous: ui.BotMessengerRoute) {
  const { routes } = await api.listBotMessengerRoutes({ botId: previous.botId });
  const current = routes.find((route) => route.id === previous.id);

  if (!current || !equals(ui.BotMessengerRouteSchema, current, previous)) throw new ChangedRoute();
}

export async function saveRoute(
  api: SettingsApi,
  route: ui.BotMessengerRoute,
  account: ui.MessengerAccount,
  previous?: ui.BotMessengerRoute,
) {
  const { accounts } = await api.listMessengerAccounts({});
  const current = accounts.find((item) => item.id === account.id);

  if (
    !current ||
    current.externalId !== account.externalId ||
    current.connectorAccountId !== account.connectorAccountId ||
    current.provider !== account.provider ||
    (!previous && !acceptsRoutes(current))
  )
    throw new ChangedRoute();

  if (previous) await checkCurrentRoute(api, previous);
  const saved = await api.saveBotMessengerRoute({ route });

  if (
    !saved.route ||
    !equals(ui.BotMessengerRouteSchema, saved.route, {
      ...route,
      id: previous?.id ?? saved.route.id,
      channelContext: saved.route.channelContext,
    })
  )
    throw new ChangedRoute();

  return saved;
}

export function routeFailure(cause: unknown) {
  const failure = ConnectError.from(cause);

  if (cause instanceof ChangedRoute || failure.code === Code.NotFound)
    return "The account or route changed. Close the form and refresh the list.";

  if (failure.code === Code.InvalidArgument) {
    if (failure.rawMessage.includes("Another bot already replies"))
      return "Another bot replies here. Choose “Notify me in Canopy” or change the channels and direct messages.";

    if (failure.rawMessage.includes("already has a route"))
      return "This bot already has a route for that account. Close the form and edit the existing route.";

    return "Canopy couldn’t save this route. Check the IDs and message options.";
  }

  return "Canopy couldn’t confirm the change. Refresh the list before trying again.";
}
