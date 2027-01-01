import type { MessageInitShape } from "@bufbuild/protobuf";
import {
  BackgroundTaskKind,
  Provider,
  type Command,
  type DirectoryEntrySchema,
  type CommandResultSchema,
  ConfigAppliedSchema,
  type Item,
  type ProfileModelsSchema,
  type MentionCatalogSchema,
  type FileSearchResultSchema,
  type GitRefsSchema,
  type WorktreeInfoSchema,
} from "@canopy/contracts";
import type { Harness } from "@canopy/domain/harnesses";
import { Context, Scope, type ManagedRuntime } from "effect";
import type { DeviceProbe } from "../config/remote.ts";
import { Journal } from "../journal/index.ts";
import type { ProfileRuntimeConfig, ResolvedProfile } from "../providers/profiles.ts";
import type { CliProbe } from "../cli-tools/discovery.ts";
import type { AcpRegistry } from "../acp-registry/registry.ts";
import type { WorktreeRoots } from "../git/worktree-roots.ts";
import type { CheckClock } from "@canopy/domain/update-checks";
import type { NativeToolPolicy } from "../providers/native-tools.ts";
import type { WorkerMemoryPressure } from "@canopy/process-governor";
import type { DockerRun } from "@canopy/process-governor/docker-pool";

export type CommandResultInit = MessageInitShape<typeof CommandResultSchema>;

export type ConfigAppliedInit = MessageInitShape<typeof ConfigAppliedSchema>;

export type DirectoryEntryInit = MessageInitShape<typeof DirectoryEntrySchema>;

export type ProfileModelsInit = MessageInitShape<typeof ProfileModelsSchema>;

export interface CommandOutput {
  readonly dataJson?: string;
  readonly acpRegistryAgents?: CommandResultInit["acpRegistryAgents"];
  readonly installedAcpAgent?: CommandResultInit["installedAcpAgent"];
  readonly preparedThreadProvider?: CommandResultInit["preparedThreadProvider"];
  readonly rewind?: MessageInitShape<typeof CommandResultSchema>["rewind"];
  readonly threadImageExport?: MessageInitShape<typeof CommandResultSchema>["threadImageExport"];
  readonly botFile?: MessageInitShape<typeof CommandResultSchema>["botFile"];
  readonly workspaceCopy?: MessageInitShape<typeof CommandResultSchema>["workspaceCopy"];
  readonly dockerPool?: CommandResultInit["dockerPool"];
  readonly researchEvaluation?: CommandResultInit["researchEvaluation"];
  readonly watchdogStarted?: CommandResultInit["watchdogStarted"];
  readonly projectAgentRoles?: CommandResultInit["projectAgentRoles"];
  readonly projectAgentRoleDocuments?: CommandResultInit["projectAgentRoleDocuments"];
  readonly threadTransfer?: MessageInitShape<typeof CommandResultSchema>["threadTransfer"];
  readonly gitPrContext?: MessageInitShape<typeof CommandResultSchema>["gitPrContext"];
  readonly threadGitStatus?: MessageInitShape<typeof CommandResultSchema>["threadGitStatus"];
  readonly branchSwitchWarning?: string;
  readonly switchedHead?: MessageInitShape<typeof CommandResultSchema>["switchedHead"];
  readonly workspaceOrigin?: string;
  readonly workspaceCloneUrl?: string;
  readonly providerAccounts?: MessageInitShape<typeof CommandResultSchema>["providerAccounts"];
  worktreeStatuses?: MessageInitShape<typeof CommandResultSchema>["worktreeStatuses"];
  readonly failedWorktreeCleanup?: MessageInitShape<typeof CommandResultSchema>["failedWorktreeCleanup"];
  worktreeBranchDeleted?: boolean;
  worktreeBranchCleanupCandidate?: boolean;
  worktreeBranchCleanupFinished?: boolean;
  readonly directoryPath?: string;
  readonly generatedText?: string;
  readonly consumedUsages?: MessageInitShape<typeof CommandResultSchema>["consumedUsages"];
  readonly entries?: DirectoryEntryInit[];
  readonly models?: ProfileModelsInit[];
  readonly login?: { verificationUrl: string; userCode: string; loginId: string; requiresCode?: boolean };
  readonly mentionCatalog?: MessageInitShape<typeof MentionCatalogSchema>;
  readonly fileSearch?: MessageInitShape<typeof FileSearchResultSchema>;
  readonly gitRefs?: MessageInitShape<typeof GitRefsSchema>;
  readonly worktree?: MessageInitShape<typeof WorktreeInfoSchema>;
  readonly importScan?: MessageInitShape<typeof CommandResultSchema>["importScan"];
  readonly importPage?: MessageInitShape<typeof CommandResultSchema>["importPage"];
  readonly importedSessionId?: string;
  readonly importLibraryContent?: MessageInitShape<typeof CommandResultSchema>["importLibraryContent"];
  readonly localSkillPreview?: MessageInitShape<typeof CommandResultSchema>["localSkillPreview"];
  readonly importSecret?: MessageInitShape<typeof CommandResultSchema>["importSecret"];
  readonly skillInstaller?: MessageInitShape<typeof CommandResultSchema>["skillInstaller"];
  readonly file?: MessageInitShape<typeof CommandResultSchema>["file"];
  readonly creativeEdit?: CommandResultInit["creativeEdit"];
  readonly threadDiff?: MessageInitShape<typeof CommandResultSchema>["threadDiff"];
  readonly threadDiffPage?: MessageInitShape<typeof CommandResultSchema>["threadDiffPage"];
  readonly threadDirectory?: MessageInitShape<typeof CommandResultSchema>["threadDirectory"];
  readonly threadFileHighlight?: MessageInitShape<typeof CommandResultSchema>["threadFileHighlight"];
  readonly agentTool?: MessageInitShape<typeof CommandResultSchema>["agentTool"];
  readonly agentTools?: MessageInitShape<typeof CommandResultSchema>["agentTools"];
  readonly remoteDevice?: CommandResultInit["remoteDevice"];
  readonly deviceArtifact?: CommandResultInit["deviceArtifact"];
}

export function successResult(commandId: string, output: CommandOutput): CommandResultInit {
  return {
    commandId,
    ok: true,
    ...(output.dataJson !== undefined && { dataJson: output.dataJson }),
    ...(output.workspaceCopy && { workspaceCopy: output.workspaceCopy }),
    ...(output.dockerPool && { dockerPool: output.dockerPool }),
    ...(output.researchEvaluation && { researchEvaluation: output.researchEvaluation }),
    ...(output.watchdogStarted && { watchdogStarted: output.watchdogStarted }),
    ...(output.projectAgentRoles && { projectAgentRoles: output.projectAgentRoles }),
    ...(output.projectAgentRoleDocuments && { projectAgentRoleDocuments: output.projectAgentRoleDocuments }),
    ...(output.threadTransfer && { threadTransfer: output.threadTransfer }),
    ...(output.botFile && { botFile: output.botFile }),
    ...(output.entries && { entries: output.entries }),
    ...(output.directoryPath && { directoryPath: output.directoryPath }),
    ...(output.models && { models: output.models }),
    ...(output.acpRegistryAgents && { acpRegistryAgents: output.acpRegistryAgents }),
    ...(output.installedAcpAgent && { installedAcpAgent: output.installedAcpAgent }),
    ...(output.preparedThreadProvider && { preparedThreadProvider: output.preparedThreadProvider }),
    ...(output.rewind && { rewind: output.rewind }),
    ...(output.login && { login: output.login }),
    ...(output.providerAccounts && { providerAccounts: output.providerAccounts }),
    ...(output.mentionCatalog && { mentionCatalog: output.mentionCatalog }),
    ...(output.fileSearch && { fileSearch: output.fileSearch }),
    ...(output.consumedUsages && { consumedUsages: output.consumedUsages }),
    ...(output.generatedText !== undefined && { generatedText: output.generatedText }),
    ...(output.gitRefs && { gitRefs: output.gitRefs }),
    ...(output.threadGitStatus && { threadGitStatus: output.threadGitStatus }),
    ...(output.switchedHead && { switchedHead: output.switchedHead }),
    ...(output.branchSwitchWarning && { branchSwitchWarning: output.branchSwitchWarning }),
    ...(output.gitPrContext && { gitPrContext: output.gitPrContext }),
    ...(output.workspaceOrigin !== undefined && { workspaceOrigin: output.workspaceOrigin }),
    ...(output.workspaceCloneUrl !== undefined && { workspaceCloneUrl: output.workspaceCloneUrl }),
    ...(output.worktree && { worktree: output.worktree }),
    ...(output.worktreeStatuses && { worktreeStatuses: output.worktreeStatuses }),
    ...(output.failedWorktreeCleanup && { failedWorktreeCleanup: output.failedWorktreeCleanup }),
    ...(output.worktreeBranchCleanupCandidate && { worktreeBranchCleanupCandidate: true }),
    ...(output.worktreeBranchCleanupFinished && { worktreeBranchCleanupFinished: true }),
    ...(output.worktreeBranchDeleted !== undefined && { worktreeBranchDeleted: output.worktreeBranchDeleted }),
    ...(output.importScan && { importScan: output.importScan }),
    ...(output.importPage && { importPage: output.importPage }),
    ...(output.importedSessionId && { importedSessionId: output.importedSessionId }),
    ...(output.importLibraryContent && { importLibraryContent: output.importLibraryContent }),
    ...(output.localSkillPreview && { localSkillPreview: output.localSkillPreview }),
    ...(output.importSecret && { importSecret: output.importSecret }),
    ...(output.skillInstaller && { skillInstaller: output.skillInstaller }),
    ...(output.file && { file: output.file }),
    ...(output.creativeEdit && { creativeEdit: output.creativeEdit }),
    ...(output.threadDiff && { threadDiff: output.threadDiff }),
    ...(output.threadDiffPage && { threadDiffPage: output.threadDiffPage }),
    ...(output.threadDirectory && { threadDirectory: output.threadDirectory }),
    ...(output.threadFileHighlight && { threadFileHighlight: output.threadFileHighlight }),
    ...(output.threadImageExport && { threadImageExport: output.threadImageExport }),
    ...(output.agentTool && { agentTool: output.agentTool }),
    ...(output.agentTools && { agentTools: output.agentTools }),
    ...(output.remoteDevice && { remoteDevice: output.remoteDevice }),
    ...(output.deviceArtifact && { deviceArtifact: output.deviceArtifact }),
  };
}

export interface WorkerHostOptions {
  /** Tests can exercise the pool protocol without access to a Docker engine. */
  readonly dockerRun?: DockerRun;
  /** Integration fixtures can exercise admission with a controlled host memory reading. */
  readonly memoryPressure?: WorkerMemoryPressure;
  /** Local-fixture transport for bot download security tests; absent in production. */
  readonly botDownloads?: import("../bots/download.ts").BotDownloadOptions;
  /** Integration fixtures can shorten clone deadlines without changing production limits. */
  readonly cloneTimeouts?: { stallTimeoutMs?: number; overallTimeoutMs?: number };
  /** Tests can shorten the production two-minute shell deadline. */
  readonly shellTimeoutMs?: number;
  /** Local enrollment credentials. Sandbox permissions must cover non-default paths, too. */
  readonly configPath?: string;
  /** Integration fixtures may shorten the grace period for background jobs during an update. */
  readonly updateBackgroundGraceMs?: number;
  readonly runtime: ManagedRuntime.ManagedRuntime<Journal, unknown>;
  readonly dataDir: string;
  readonly clientVersion: string;
  readonly probe?: DeviceProbe;
  /** Provider CLI discovery (docs/provider-cli.md); default: this device. */
  readonly cliProbe?: CliProbe;
  readonly acpRegistry?: AcpRegistry;
  /** Injectable timer for CLI check scheduling. */
  readonly cliCheckClock?: CheckClock;
  /** Environment of CLI installs (default: the worker's, without secret-looking variables). */
  readonly cliEnv?: Readonly<Record<string, string | undefined>>;
  /**
   * The device owner's Claude and Codex homes (login, default effort). Default: $CLAUDE_CONFIG_DIR / $CODEX_HOME
   * of the worker process at start, else ~/.claude and ~/.codex.
   */
  readonly deviceHomes?: {
    readonly claude: string;
    readonly claudeSecureStorage?: string;
    readonly codex: string;
    readonly grok?: string;
    readonly antigravity?: string;
    readonly gemini?: string;
    readonly pi?: string;
    readonly "oh-my-pi"?: string;
    readonly piSessions?: string;
    readonly t3?: string;
    readonly ompSessions?: string;
    readonly grokAuthPath?: string;
    readonly agents?: string;
    /** The directory of Claude's `.claude.json` when it is not the Claude home (the default home: `~`). */
    readonly claudeAccount?: string;
  };
  /** Managed worktree roots (resolveWorktreeRoots); default: `<data_dir>/worktrees` only. */
  readonly worktreeRoots?: WorktreeRoots;
  readonly log?: (message: string) => void;
  /** Full access turns (no sandbox, no prompts) are allowed unless the device turned them off (worker.json). */
  readonly fullAccess?: boolean;
  /** The bundled worker started by Canopy Desktop in local mode. */
  readonly localWorker?: boolean;
}

export interface ProviderRuntimeHandle<S> {
  readonly key: string;
  readonly scope: Scope.Closeable;
  readonly context: Context.Context<S>;
  readonly nativeTools?: NativeToolPolicy;
}

export class CommandError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** Deterministic failures are remembered for redelivery; transient ones are not. */
    readonly final: boolean,
    readonly consumedUsages: NonNullable<MessageInitShape<typeof CommandResultSchema>["consumedUsages"]> = [],
  ) {
    super(message);
  }
}

export function kindOf(item: Item): BackgroundTaskKind | undefined {
  return item.content.case === "backgroundTask" ? item.content.value.kind : undefined;
}

export function taskOf(item: Item): string | undefined {
  return item.content.case === "backgroundTask" ? item.content.value.taskId : undefined;
}

export type AcpHarness = "grok" | "antigravity" | "acp";

/** ACP runtimes use one registry keyed by harness and instance. */
export function acpHarness(provider: Provider): AcpHarness | undefined {
  if (provider === Provider.ACP) return "acp";

  if (provider === Provider.GROK) return "grok";

  if (provider === Provider.ANTIGRAVITY) return "antigravity";

  return undefined;
}

/** A profile serves the providers it lists (both by default). */
export function usableBy(profile: ResolvedProfile, provider: Harness): boolean {
  return profile.providers.includes(provider);
}

export interface CodexGroup {
  readonly browser?: import("../providers/codex/browser-only.ts").BrowserSession;
  /** Settings of the process: a change restarts it. */
  readonly key: string;
  readonly profiles: ResolvedProfile[];
  /** Variables of the process (a profile's own). */
  readonly env: Readonly<Record<string, string>>;
  /** The instance's runtime (executable, homes, launch arguments). */
  readonly runtime: ProfileRuntimeConfig;
  /** The instance a process of its own serves. */
  readonly id?: string;
}

export function codexProfileGroup(profileId: string): string {
  return `profile:${profileId}`;
}

/** The provider a command starts work for (admission: turns wait for an install of its CLI). */
export function commandProvider(command: Command): Provider | undefined {
  const kind = command.kind;

  switch (kind.case) {
    case "startTurn":
    case "createThread":
    case "setGoal":
    case "rewindThread":
      return kind.value.thread?.provider || undefined;
    case "prepareThreadProvider":
      return kind.value.target?.provider || undefined;
    case "generateText":
    case "runBotTurn":
      return kind.value.provider || undefined;
    default:
      return undefined;
  }
}
