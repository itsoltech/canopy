import type {
  AcpClient,
  AcpOptions,
  InitializeResult,
  SessionResult,
  PermissionRequest,
  PermissionResult,
  ToolCall,
} from "@canopy/acp";
import type {
  InteractionRequest,
  InteractionResponse,
  PermissionMode,
  ThreadEvent,
  ThreadSpec,
  UserInput,
} from "@canopy/contracts";
import type { JsonValue } from "@canopy/domain";
import type { HarnessKind } from "@canopy/domain/diagnostics";
import type { ThreadMediaOptions } from "../mcp-media.ts";
import type { ThreadEventInit } from "../../journal/index.ts";
import type { ResolvedProfile } from "../profiles.ts";
import type { AutomationMcpOptions } from "../local-automation.ts";
import type { AcpEventMapper } from "./mapping.ts";
import type { AcpPermissionEntry } from "./permissions.ts";
import type { SessionClient } from "./session-client.ts";

export interface AcpThreadOptions extends AutomationMcpOptions, ThreadMediaOptions {
  dataDir: string;
  executable: string;
  linkDeviceLogin: boolean;
  idleUnloadMs?: number;
  profile(id: string): ResolvedProfile | undefined;
  completionFailure?(text: string): Promise<{ reason: string; errorCode: string } | undefined>;
  sessionSettled?(spec: ThreadSpec, nativeId: string): Promise<void>;
  record(threadId: string, init: ThreadEventInit): Promise<ThreadEvent>;
  interact(request: InteractionRequest, signal?: AbortSignal): Promise<InteractionResponse>;
}

export interface AcpSettings {
  model: string;
  effort: string;
  permissionMode: PermissionMode;
}

export interface AcpThreadLaunch {
  options: AcpOptions;
  validate?(info: InitializeResult): void;
  cleanup?(): void | Promise<void>;
  configure(client: AcpClient, session: SessionResult): Promise<void>;
  mapper(turnId: string): AcpEventMapper;
  permission(entry: AcpPermissionEntry, request: PermissionRequest, signal: AbortSignal): Promise<PermissionResult>;
}

export interface AcpProvider {
  kind: HarnessKind;
  name: string;
  launch(spec: ThreadSpec, profile: ResolvedProfile, settings: AcpSettings, resuming: boolean): AcpThreadLaunch;
  platformUse?(tool: ToolCall): { name: string; args: JsonValue } | undefined;
}

export interface PendingAcpSteer {
  readonly input: UserInput;
  delivered: boolean;
  readonly settled: Promise<void>;
  markDelivered(): void;
}

export interface AcpThreadSession extends AcpPermissionEntry {
  client: SessionClient;
  prompting: boolean;
  session: SessionResult;
  mapper(turnId: string): AcpEventMapper;
  dispose(): Promise<void>;
  turn: AbortController | undefined;
  settings: string;
  toolUses: Map<string, { name: string; args: JsonValue }>;
  steers: Map<string, PendingAcpSteer>;
  idleTimer?: ReturnType<typeof setTimeout>;
}
