import type { GitHubAccounts } from "../github/index.ts";
import type { ui } from "@canopy/contracts";
import type { AttachmentLimits } from "@canopy/domain";
import type { ManagedRuntime } from "effect";
import type { AttachmentStore, GatewayStore } from "../store/index.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { BotStore } from "../bots/store.ts";
import type { MessengerStore } from "../messengers/store.ts";
import type { SlackTransport } from "../messengers/slack-http.ts";
import type { ConnectorStore } from "./store.ts";

/**
 * What the connectors service needs from its gateway (docs/architecture.md, "Usługi domenowe"). The gateway core
 * implements it in core-composition.ts; nothing in connectors/ imports core/ (canopy/no-core-imports).
 */

/** The repositories connector effects use. */
export type ConnectorServices =
  | ConnectorStore
  | GatewayStore
  | AttachmentStore
  | BotStore
  | MessengerStore
  | StoreDatabase;

/** The gateway's runtime, narrowed to the connector repositories. The same instance keys database action scopes. */
export type ConnectorRuntime = ManagedRuntime.ManagedRuntime<ConnectorServices, unknown>;

/** The gateway's turn permission fence (one per runtime), shared with mode switches and other gateway tools. */
export interface ConnectorTurnFence {
  /** Run a permission-dependent mutation after pending mode changes of the thread, and before later ones. */
  withTurnPermissionMutation<A>(threadId: string, perform: () => Promise<A>): Promise<A>;
  /** Read the turn's permissions again while a mode switch overlaps the read. */
  readTurnPermissions<A>(threadId: string, turnId: string, read: () => Promise<A>): Promise<A>;
}

export interface ConnectorHost extends ConnectorTurnFence {
  readonly userId: string;
  readonly runtime: ConnectorRuntime;
  readonly github: GitHubAccounts;
  readonly messengerTransport?: SlackTransport | undefined;
  readonly testTimeoutMs?: number | undefined;
  attachmentLimits(): Promise<AttachmentLimits>;
  log?: ((message: string) => void) | undefined;
  /** Publish a connector permission interaction. */
  interaction(interaction: ui.Interaction): Promise<void>;
}
