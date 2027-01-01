/** Public imports for the API and gateway composition. Low-level callers import the leaves they use. */
export { MessengerRuntime } from "./runtime.ts";

export type { MessengerHost, MessengerServices, MessengerDatabaseRuntime } from "./ports.ts";

export { MessengerStore } from "./store.ts";

export { slackMessengerAppManifest, slackMessengerAppCreateUrl } from "./slack.ts";

export { messengerAdapter } from "./adapters.ts";

export { MessengerError } from "./messenger-error.ts";

export { invalidMessengerTokens } from "./account-tokens.ts";

export { messengerProvider, type MessengerProvider } from "./provider.ts";

export type { DiscordPresence } from "./discord-presence.ts";

export { isDiscordInvitation, type DiscordInvitation } from "./discord-invitation.ts";

export { DiscordCall, sameDiscordTarget, type DiscordTarget } from "./discord-call.ts";
