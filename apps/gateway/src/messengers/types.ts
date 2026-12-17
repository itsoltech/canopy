import type { MessengerProvider } from "./provider.ts";

export interface MessengerAccount {
  id: string;
  ownerUserId: string;
  name: string;
  provider: MessengerProvider;
  externalId: string;
  connectorAccountId?: string;
  requiresSlackUser: boolean;
  enabled: boolean;
  status: string;
}

export interface MessengerCredentials {
  appToken: string;
  botToken: string;
}

/** Gateway-only sealed bot authorization. Never returned by runtime credential acquisition. */
export interface SlackBotAuthorization extends MessengerCredentials {
  refreshToken?: string | undefined;
  expiresAt?: number | undefined;
  clientId?: string | undefined;
  appId?: string | undefined;
  teamId?: string | undefined;
}

export interface SaveMessengerAccount {
  /** Required for a new account; an existing account keeps its provider. */
  provider?: MessengerProvider;
  /** Verified by the gateway adapter before persisting stand-alone credentials. */
  externalId?: string;
  /** Revision of an existing stand-alone token pair used for validation outside the transaction. */
  validatedRevision?: bigint;
  id?: string;
  connectorAccountId?: string;
  name: string;
  enabled?: boolean;
  /** Slack Socket Mode only. */
  appToken?: string;
  botToken?: string;
}

export interface MessengerRoute {
  id: string;
  botId: string;
  accountId: string;
  channelIds: string[];
  userIds: string[];
  directMessages: boolean;
  mentions: boolean;
  observe: boolean;
  channelContext: boolean;
  delivery: "reply" | "notify";
  instructions: string;
}

export type SaveMessengerRoute = Omit<MessengerRoute, "id" | "channelContext"> & {
  id?: string;
  channelContext?: boolean;
};

export interface AccountLease {
  accountId: string;
  holder: string;
  token: string;
}

export interface MessengerEvent {
  id: string;
  accountId: string;
  channelId: string;
  /** Empty for the channel root; the provider thread root for replies. */
  threadId: string;
  messageId: string;
  authorId: string;
  /** Display name supplied by the provider for this sender. Route authorization only uses authorId. */
  authorName?: string;
  channelName?: string;
  text: string;
  fileIds?: readonly string[];
  timestamp: string;
  editedTimestamp?: string;
  /** Provider message this message replies to, used to find its conversation when there is no native thread. */
  replyTo?: string;
  ownMutation?: boolean;
  mention: boolean;
  direct: boolean;
  kind?: "message" | "edit" | "delete";
}

export type RouteIngestOutcome =
  | "buffered"
  | "duplicate_message"
  | "message_updated"
  | "message_deleted"
  | "original_message_ignored"
  | "original_message_missing"
  | "route_not_triggered";

export type MessengerIngestOutcome = RouteIngestOutcome | "bots_disabled" | "duplicate_event" | "no_matching_route";

export interface SteerInput {
  id: string;
  botId: string;
  turnId: string;
  conversationId: string;
  text: string;
}

/** A stored attachment sent with a reply; the gateway reads its bytes just before sending. */
export interface OutboundFile {
  name: string;
  mimeType: string;
  data: Uint8Array;
}

export interface OutboundMessage {
  id: string;
  accountId: string;
  channelId: string;
  threadId: string;
  /** May be empty when the reply consists of files. */
  text: string;
  files?: readonly OutboundFile[];
}

export interface OutboundResult {
  /** Provider explicitly refused the write, so it is known not to have been sent. */
  refused?: boolean;
  refusalCode?: string;
  sent: boolean;
  channelId?: string;
  messageId?: string;
  retryAfterMs?: number;
  uncertain?: boolean;
}

export interface ConversationContext {
  provider: MessengerProvider;
  conversationId: string;
  accountId: string;
  channelId: string;
  threadId: string;
  instructions: string;
  delivery: "reply" | "notify";
}

export interface RouteRow {
  id: string;
  bot_id: string;
  account_id: string;
  channel_ids: string[] | string;
  user_ids: string[] | string;
  direct_messages: boolean | 0 | 1;
  mentions: boolean | 0 | 1;
  observe: boolean | 0 | 1;
  channel_context: boolean | 0 | 1;
  delivery: "reply" | "notify";
  instructions: string;
}

export interface ConversationRow {
  id: string;
  route_id: string;
  channel_id: string;
  thread_id: string;
  direct: boolean | 0 | 1;
  open_until: Date | string;
  first_received_at: Date | string | null;
  last_received_at: Date | string | null;
  last_dispatched_at: Date | string | null;
}
