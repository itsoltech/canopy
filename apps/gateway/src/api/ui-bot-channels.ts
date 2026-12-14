import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import { slackBotAppManifest } from "../connectors/index.ts";
import {
  MessengerStore,
  slackMessengerAppManifest,
  slackMessengerAppCreateUrl,
  messengerAdapter,
  MessengerError,
  invalidMessengerTokens,
  messengerProvider,
  type MessengerProvider,
} from "../messengers/index.ts";
import { type GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { unwrap } from "./ui-errors.ts";
import { actorUserId } from "./actor.ts";
import { manageDiscordAccess } from "./discord-access.ts";
import { Invalid, NotFound } from "../store/index.ts";
import type { UiHandlers } from "./ui-service.ts";

export function botChannelHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "listMessengerAccounts"
  | "saveMessengerAccount"
  | "deleteMessengerAccount"
  | "listBotMessengerRoutes"
  | "manageDiscordAccess"
  | "saveBotMessengerRoute"
  | "deleteBotMessengerRoute"
> {
  const state = core[coreState];
  const owner = (context: HandlerContext) => actorUserId(core, context);

  return {
    listMessengerAccounts: (_r, context) =>
      messengerGuard(async () => {
        const botApp = slackBotAppManifest();

        return create(ui.ListMessengerAccountsResponseSchema, {
          accounts: (await state.actions.run(MessengerStore.use((s) => s.accounts(owner(context))))).map((account) =>
            create(ui.MessengerAccountSchema, account),
          ),
          slackAppManifest: slackMessengerAppManifest(),
          slackAppCreateUrl: slackMessengerAppCreateUrl(),
          slackBotAppManifest: botApp.manifest,
          slackBotAppCreateUrl: botApp.createUrl,
        });
      }),
    saveMessengerAccount: (r, context) =>
      messengerGuard(async () => {
        const provider = r.provider ? messengerProvider(r.provider) : undefined;

        if (r.provider && !provider)
          throw new ConnectError("Choose Slack, Telegram or Discord and try again.", Code.InvalidArgument);
        const validation = await validateStandaloneEdit(core, owner(context), r, provider, context.signal);

        const account = await state.actions.run(
          MessengerStore.use((s) =>
            s.saveAccount(owner(context), {
              ...(r.id && { id: r.id }),
              ...(provider && { provider }),
              name: r.name,
              ...(r.connectorAccountId && { connectorAccountId: r.connectorAccountId }),
              ...validation,
              ...(r.enabled !== undefined && { enabled: r.enabled }),
              ...(r.appToken !== undefined && { appToken: r.appToken }),
              ...(r.botToken !== undefined && { botToken: r.botToken }),
            }),
          ),
        );

        core.messengers.wake();

        return create(ui.SaveMessengerAccountResponseSchema, { account: create(ui.MessengerAccountSchema, account) });
      }),
    deleteMessengerAccount: (r, context) =>
      messengerGuard(async () => {
        await state.actions.run(MessengerStore.use((s) => s.deleteAccount(owner(context), r.accountId)));
        core.messengers.wake();

        return create(ui.DeleteMessengerAccountResponseSchema);
      }),
    manageDiscordAccess: (r, context) => messengerGuard(() => manageDiscordAccess(core, r, context)),
    listBotMessengerRoutes: (r, context) =>
      messengerGuard(async () => {
        await core.bots.get(r.botId);
        const routes = await state.actions.run(MessengerStore.use((s) => s.routes(owner(context), r.botId)));

        return create(ui.ListBotMessengerRoutesResponseSchema, {
          discordAccessAvailable: true,
          discordVoiceAvailable: await core.bots.voice.destination(r.botId, true).then(
            () => true,
            () => false,
          ),
          routes: routes.map((route) => create(ui.BotMessengerRouteSchema, route)),
        });
      }),
    saveBotMessengerRoute: (r, context) =>
      messengerGuard(async () => {
        if (!r.route) throw new ConnectError("Choose a messenger route and try again.", Code.InvalidArgument);
        const input = r.route;

        if (input.delivery !== "reply" && input.delivery !== "notify")
          throw new ConnectError("Choose how to deliver messages and try again.", Code.InvalidArgument);

        const delivery = input.delivery;

        const route = await state.actions.run(
          MessengerStore.use((s) =>
            s.saveRoute(owner(context), {
              ...(input.id && { id: input.id }),
              botId: input.botId,
              accountId: input.accountId,
              channelIds: input.channelIds,
              userIds: input.userIds,
              directMessages: input.directMessages,
              mentions: input.mentions,
              observe: input.observe,
              ...(input.channelContext !== undefined && { channelContext: input.channelContext }),
              delivery,
              instructions: input.instructions,
            }),
          ),
        );

        core.messengers.wake();

        return create(ui.SaveBotMessengerRouteResponseSchema, { route: create(ui.BotMessengerRouteSchema, route) });
      }),
    deleteBotMessengerRoute: (r, context) =>
      messengerGuard(async () => {
        await state.actions.run(MessengerStore.use((s) => s.deleteRoute(owner(context), r.routeId)));
        core.messengers.wake();

        return create(ui.DeleteBotMessengerRouteResponseSchema);
      }),
  };
}

async function validateStandaloneEdit(
  core: GatewayCore,
  userId: string,
  request: ui.SaveMessengerAccountRequest,
  provider: MessengerProvider | undefined,
  signal: AbortSignal,
) {
  const { connectorAccountId, id, appToken, botToken } = request;

  if (connectorAccountId || (id && appToken === undefined && botToken === undefined)) return undefined;

  const { messengerTransport } = core[coreState].options;

  const previous = id
    ? await core[coreState].actions.run(MessengerStore.use((s) => s.standaloneCredentialsForSave(userId, id)))
    : undefined;

  if (id && !previous) return undefined;

  const credentials = {
    appToken: appToken ?? previous?.appToken ?? "",
    botToken: botToken ?? previous?.botToken ?? "",
  };

  const accountProvider = previous?.provider ?? provider ?? "slack";

  // Saving checks the token shape first, so a malformed token never reaches the provider.
  if (invalidMessengerTokens(accountProvider, credentials, false)) return undefined;

  const { externalId } = await messengerAdapter(accountProvider).validate(credentials, signal, messengerTransport);

  return { externalId, ...(previous && { validatedRevision: previous.revision }) };
}

/** Fixed owner-facing guidance for provider setup codes; provider text is never shown. */
const setupErrors = new Map([
  ["unauthorized", "The bot token was rejected. Copy it again and try again."],
  ["webhook_active", "This Telegram bot has a webhook. Remove it with deleteWebhook, then connect the bot again."],
  [
    "message_content_intent",
    "Turn on Message Content Intent for this bot in the Discord Developer Portal, then connect it again.",
  ],
]);

/** Never echo or log provider failures, SQL parameters or write-only credentials. */
async function messengerGuard<A>(perform: () => Promise<A>): Promise<A> {
  try {
    return await perform();
  } catch (cause) {
    if (cause instanceof ConnectError) throw cause;
    const failure = unwrap(cause);

    if (failure instanceof Invalid) throw new ConnectError(failure.message, Code.InvalidArgument);

    if (failure instanceof NotFound) throw new ConnectError(failure.message, Code.NotFound);

    const setup =
      failure instanceof MessengerError && failure.kind === "configuration" && setupErrors.get(failure.code);

    if (setup) throw new ConnectError(setup, Code.FailedPrecondition);

    throw new ConnectError("Messenger request failed. Check the configuration and try again.", Code.Internal);
  }
}
