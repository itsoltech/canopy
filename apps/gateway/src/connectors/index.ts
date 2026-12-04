/**
 * The connectors module's public entry point for the API and the gateway composition (docs/architecture.md,
 * "Usługi domenowe"). Repositories, bots, GitHub and other low-level callers keep importing the leaf modules
 * they use, so the service never joins their import cycles.
 */

export { ConnectorsRuntime } from "./runtime.ts";

export type { ConnectorHost, ConnectorRuntime, ConnectorServices, ConnectorTurnFence } from "./ports.ts";

export { ConnectorFailure } from "./store.ts";

export { ConnectorTestFailure } from "./test-error.ts";

export { connectorOAuthError } from "./oauth-error.ts";

export { slackBotAppManifest } from "./slack-app.ts";
