import type { JsonValue as ProtoJson } from "@bufbuild/protobuf";
import type { bots } from "@canopy/contracts";
import type { JsonObject, JsonValue } from "@canopy/domain";
import type { ConversationContext } from "../messengers/types.ts";
import type { BotConversationAccess } from "./conversation-access-key.ts";

/** Stored on the call and returned to the model as JSON; `JSON.stringify` drops undefined members. */
export type ToolResult = JsonValue | undefined | readonly ToolResult[] | { readonly [key: string]: ToolResult };

export interface ToolSpec {
  /** Legacy marker on saved calls from before direct Desktop. Used to verify existing thread reports. */
  desktopShortcut?: boolean;
  /** Gateway snapshot of a deletion's actual targets and dependent work, never supplied by the model. */
  deletionScope?: string;
  /** Persisted by the gateway when a call uses owner permissions beyond a direct owner input. */
  ownerAccessRequired?: boolean;
  name: string;
  description: string;
  parameters: JsonObject;
  source: "platform" | "mcp";
  serverId?: string;
  /** Account binding at admission, used to authorize later operation reads. */
  connectorAccessRevision?: string;
  /** Bound by the gateway when planning a pool call. Parked continuations retain it. */
  poolGrant?: { id: string; branch?: string; gitRevision?: string };
  /** Native GitHub approvals are bound to the grant and account revisions offered to the bot. */
  repositoryAccessRevision?: string;
  serverName?: string;
  remoteName?: string;
  readOnly?: boolean;
  dangerous?: boolean;
  /** One approved text reply to a private callback's original Slack thread. */
  sourceSlackReply?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: JsonObject;
}

export interface ModelMessage {
  role: "user" | "assistant" | "tool";
  text: string;
  attachmentNotice?: string;
  sourceFiles?: readonly {
    message_id: string;
    attachment_id?: string;
    status: "attached" | "unavailable";
    reason?: "files_disabled";
  }[];
  attachments?: readonly import("../store/attachments.ts").StoredAttachment[];
  messageId?: string;
  ownerMessage?: boolean;
  /** Gateway provenance retained independently of the untrusted message text. */
  source?: {
    provider: string;
    sender: string;
    account_id?: string;
    channel_id?: string;
    thread_id?: string;
    conversation_id?: string;
    destination?: string;
  };
  turnId?: string;
  botReactions?: readonly string[];
  createdAt?: string;
  calls?: ToolCall[];
  callId?: string;
}

/** A tool call as a model implementation returns it; the runtime decodes its arguments into a JSON object. */
export interface ModelToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface ModelReply {
  text: string;
  calls: ModelToolCall[];
}

export interface ModelInput {
  voiceSessionId?: string;
  ownerAccess?: boolean;
  turn?: BotTurn;
  memoryContext?: string;
  handoffContext?: string;
  slackContextKey?: string;
  isolatedInput?: boolean;
  sharedConversation?: boolean;
  browserReport?: boolean;
  historyGeneration?: string;
  conversationAccess?: BotConversationAccess;
  conversation?: ConversationContext;
  sourceScopedContext?: boolean;
  configuration: bots.BotConfiguration;
  instructions: string;
  messages: ModelMessage[];
  tools: ToolSpec[];
  withheldTools?: ToolSpec[];
  loginGrantId?: string;
  signal: AbortSignal;
}

export type BotModel = (input: ModelInput) => Promise<ModelReply>;

export type BotSteerDelivery = Pick<
  import("@canopy/contracts").SteerBotTurn,
  "botId" | "turnId" | "inputId" | "text"
> & { workerId: string };

export interface BotRow {
  history_generation?: string;
  id: string;
  owner_user_id: string;
  /** jsonb: the BotConfiguration in its protobuf JSON form. */
  configuration: ProtoJson;
  created_at: Date;
  updated_at: Date;
  revision: string | bigint;
  status_line: string;
  last_read_seq: string | bigint;
  unread_count?: number | string;
  archived_at: Date | null;
  deleted_at: Date | null;
  created_by_bot_id: string | null;
  created_by_bot_name: string;
  /** Stage 8: frozen for or moved by a move to another computer; notes of a bot that moved here. */
  moved_to?: string | null;
  move_notes?: { from_name?: string } | null;
  /** Joined: what the bot that moved here still needs connected on this computer. */
  move_reconnect?: string[] | null;
}

export interface BotTurn {
  created_at?: Date | string;
  reaction_input?: boolean;
  client_request_id: string;
  /** Null for the private owner conversation; external history is scoped to this UUID. */
  conversation_id?: string | null;
  slack_context_epoch?: string | bigint | null;
  id: string;
  bot_id: string;
  input: string;
  hops: number;
  status: string;
  checkpoint: ModelMessage[];
  ownerContext?: boolean;
  lease_token: string;
  reply_to_bot_id: string | null;
  exchange_id: string | null;
  remote_recipient_ref?: string | null;
  routine_id: string | null;
  routine_title: string;
  /** A continuation that first runs the approved call of this parked approval. */
  resume_approval_id?: string | null;
  /** jsonb: the BotConfiguration in its protobuf JSON form. */
  handoff_configuration: ProtoJson | null;
  handoff_instance_label: string | null;
  handoff_deadline: Date | null;
}

export interface StoredCall {
  /** Local dispatch lifetime only. Never persisted with the descriptor or arguments. */
  signal?: AbortSignal;
  id: string;
  turn_id: string;
  call_key: string;
  /** Included when planning or replaying a call through the approval pipeline. */
  has_approval?: boolean;
  tool: ToolSpec;
  arguments: JsonObject;
  status: string;
  result: ToolResult;
}

export interface PreparedBotTool {
  /** Actual scope needs an owner decision even under full access. */
  needsOwnerDecision?: boolean;
  prompt?: string;
  statusPhrase?: string;
  /** Resolved target IDs for approval rules. Keep the saved model arguments for replay. */
  approvalArguments?: JsonObject;
  /** The tool asks for a card this time, whatever the bot's policy (e.g. a frequent event trigger). */
  requireApproval?: boolean;
  /** Gateway-verified exception for this call; an existing card still governs the decision. */
  approvalExempt?: boolean;
  /** An explicit pool decision applies even to Full access. */
  poolApproval?: "ask" | "automatic";
  restrictedThreadId?: string;
}

export interface McpConnection {
  namespace?: string;
  id: string;
  name: string;
  url: string;
  transport: string;
  enabled: boolean;
  headers: Record<string, string>;
}

export type { ThreadFileTransfer } from "../store/image-publications.ts";
