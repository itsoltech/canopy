import type { JournalWindow } from "../gateway-link/journal-window.ts";
import { providersOf } from "../providers/profiles.ts";
import { AcpRegistry } from "../acp-registry/registry.ts";
import { ThreadSecretFiles } from "./thread-secrets.ts";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  Provider,
  type ProviderUsageReport,
  type AgentToolCall,
  type AgentToolResult,
  type InteractionRequest,
  type InteractionResponse,
  type WorkerConfig,
} from "@canopy/contracts";
import { instanceShadowHome, type AppliedConfig } from "../config/remote.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import { t3ImportHome } from "../import/scan-t3.ts";
import { piImportHomes } from "../import/pi-homes.ts";
import { defaultAntigravityHome } from "../config/homes.ts";
import { deviceClaudeHome } from "../providers/claude/home.ts";
import { claudeConfigurationHomes } from "../providers/claude/configuration-homes.ts";
import { ClaudeThreads } from "../providers/claude/threads.ts";
import { deviceCodexHome } from "../providers/codex/home.ts";
import { CodexThreads } from "../providers/codex/threads.ts";
import type { AcpThreads } from "../providers/acp/threads.ts";
import { CliTools } from "../cli-tools/index.ts";
import { AgentTools } from "../agent-tools/index.ts";
import { WorktreeDiscovery } from "../git/discovery.ts";
import type { HeadTracker } from "../git/heads.ts";
import { CatalogCache } from "../mentions/catalog.ts";
import { AttachmentFiles, AttachmentError } from "../attachments/files.ts";
import { PreviewStore } from "../images/index.ts";
import { ThreadImageExports } from "../images/exports.ts";
import { windowsLocalTempRoot } from "../images/export-local-temp.ts";
import { MarkdownImageImports } from "../images/markdown-imports.ts";
import { WorkerImport } from "../import/service.ts";
import { AccountStatuses } from "../providers/account-status.ts";
import { resolveWorktreeRoots, type WorktreeRoots } from "../git/worktree-roots.ts";
import { HostVoice } from "./host-voice.ts";
import { ThreadAdmissions } from "./thread-admissions.ts";
import { CreativeRenders } from "./creative-renders.ts";
import { OpenAiPricingCatalog, XaiPricingCatalog } from "../providers/pricing/model-catalog.ts";
import { AntigravityPricing } from "../providers/antigravity/pricing.ts";

import { createWindowsMemoryPressure, type WorkerMemoryPressure } from "@canopy/process-governor";
import { WORKER_MEMORY_PRESSURE } from "@canopy/domain";
import {
  CommandError,
  type ProviderRuntimeHandle,
  type ProfileModelsInit,
  type WorkerHostOptions,
} from "./host-types.ts";
import type { UsageObserver } from "./usage-limits.ts";

export class HostState {
  readonly #memoryPressure: WorkerMemoryPressure | undefined;
  readonly acpRegistry: AcpRegistry;
  readonly pricing: OpenAiPricingCatalog;
  readonly xaiPricing: XaiPricingCatalog;
  readonly antigravityPricing: AntigravityPricing;
  readonly usage = new Map<string, ProviderUsageReport>();
  readonly usageRefreshers = new Map<string, () => void>();
  readonly usageObservers = new Map<string, UsageObserver>();
  readonly accounts = new AccountStatuses();
  readonly authAbort = new AbortController();
  readonly secrets: ThreadSecretFiles;
  /** Provider CLIs on this device: reports and installs on demand (docs/provider-cli.md). */
  cli!: CliTools;
  /** Local browser, desktop and device automation tools (docs/automation-tools.md). */
  agentTools!: AgentTools;
  /** The live branch of the threads' checkouts (GitHeads, docs/worktrees.md). */
  heads!: HeadTracker;
  /** Provider per thread (from the commands' ThreadSpec): running turns per provider. */
  readonly threadProviders = new Map<string, Provider>();
  /** Turns being admitted per provider (between StartTurn and turnStarted). */
  readonly admittingBy = new Map<Provider, number>();
  readonly generationRequests = new Map<string, AbortController>();
  readonly generations = new Map<AbortController, Promise<void>>();
  readonly shellRuns = new Map<
    string,
    {
      threadId: string;
      turnId: string;
      startTurn: boolean;
      controller: AbortController;
      pending: Promise<import("@canopy/contracts").ShellResult>;
    }
  >();
  closing = false;
  readonly options: WorkerHostOptions;
  config: AppliedConfig | undefined;
  /** The configuration as received: checked again on ProbeProviders and after a login from the app. */
  received: WorkerConfig | undefined;
  /** The last sign-in from the app per instance id, reported with its account (ProviderAccountStatus.login_*). */
  readonly loginOutcomes = new Map<string, { loginId: string; outcome: "pending" | "signed_in" | "failed" }>();
  /** Finished sign-ins per instance id: a new one restarts the instance's Codex process once it is idle. */
  readonly loginGenerations = new Map<string, number>();
  delivery: JournalWindow | undefined;
  link: GatewayLink | undefined;
  /** Runtime snapshots per instance; configuration changes drain only the affected instance. */
  readonly codex = new Map<string, ProviderRuntimeHandle<CodexThreads>>();
  readonly claude = new Map<string, ProviderRuntimeHandle<ClaudeThreads>>();
  readonly acp = new Map<
    string,
    { key: string; runtime: AcpThreads; close: () => Promise<void>; refreshUsage?: (force?: boolean) => Promise<void> }
  >();
  readonly browserSessions = new Map<string, import("../providers/codex/browser-only.ts").BrowserSession>();
  readonly threadInstances = new Map<string, string>();
  readonly runtimeUsers = new Map<string, number>();
  readonly staleRuntimes = new Set<string>();
  runtimeReconcile: Promise<void> = Promise.resolve();
  readonly runtimeWaiters = new Set<() => void>();
  /** The worker is stopping (shutdown): runtimes stay down, tasks they kill end as worker_shutdown. */
  shuttingDown = false;
  readonly codexRestart = new Map<string, Promise<void>>();
  readonly running = new Set<string>();
  readonly closedThreads = new Set<string>();
  readonly unloadingThreads = new Set<string>();
  readonly threadCleanup = new Map<string, Promise<void>>();
  readonly rewindingThreads = new Set<string>();
  readonly voice = new HostVoice();
  readonly turnAdmissions = new ThreadAdmissions();
  readonly creativeRenders = new CreativeRenders();
  updateDraining = false;
  admitting = 0;

  readonly interactions = new Map<string, { request: InteractionRequest; resolve: (r: InteractionResponse) => void }>();
  readonly toolCalls = new Map<
    string,
    { call: AgentToolCall; resolve: (r: AgentToolResult) => void; cancel?: () => void }
  >();
  /** Last model catalog (ModelCatalog), re-sent after a reconnect. */
  catalog: { configVersion: bigint; profiles: ProfileModelsInit[] } | undefined;
  /** Taken at start: the Claude runtime points this process's CLAUDE_CONFIG_DIR at the isolated home. */
  readonly deviceHomes: NonNullable<WorkerHostOptions["deviceHomes"]>;
  /** Claude's mention catalogs (a listing starts Claude Code); Codex answers skills/list from its own cache. */
  readonly catalogs = new CatalogCache();
  /** The isolated Claude config dir per instance (skills and commands). */
  readonly claudeHomes = new Map<string, string>();

  /** Durable Grok sessions of an instance ("" = native): `<data_dir>/grok/<instance>/sessions` (grok/launch.ts). */
  grokSessions(profileId: string): string {
    return join(this.options.dataDir, "grok", profileId || "native", "sessions");
  }

  /** The private Codex home of an instance ("" = native): its shadow home, else `<data_dir>/codex-home`. */
  codexHome(profileId: string): string {
    const id = profileId || "native";

    return (
      instanceShadowHome(this.options.dataDir, "codex", id, this.#runtimeOf(id, "codex")) ??
      join(this.options.dataDir, "codex-home")
    );
  }

  /** Selected Claude session home, including shared storage, before its runtime starts (docs/import.md). */
  claudeHome(profileId: string): string {
    const id = profileId || "native";

    // Imports use the newest applied configuration while a previous runtime drains. Existing threads use their
    // durable journal binding through the Claude session runtime, so this resolver must not retain the old snapshot.
    return claudeConfigurationHomes(this.options.dataDir, id, this.#runtimeOf(id, "claude"), this.deviceHomes.claude)
      .home;
  }

  /** The instance's runtime settings for this harness (an id may name instances of other harnesses, too). */
  #runtimeOf(id: string, harness: "claude" | "codex" | "grok") {
    return this.config?.profiles.find((p) => p.config.id === id && providersOf(p.config).includes(harness))?.config
      .runtime;
  }
  readonly files: AttachmentFiles;
  readonly previews: PreviewStore;
  readonly imageExports: ThreadImageExports;
  readonly markdownImages = new MarkdownImageImports();
  /** CLI import (docs/import.md): scans and reads the device's CLI homes on the owner's request. */
  readonly imports: WorkerImport;
  /** Working directory per thread (from the commands' ThreadSpec): view_image's scope. */
  readonly cwds = new Map<string, string>();
  /** Committed destination while the active provider still owns its previous directory. */
  readonly nextWorkspaces = new Map<string, string>();
  readonly removingPaths = new Set<string>();
  readonly switchingPaths = new Set<string>();
  /** Managed git worktree roots (docs/worktrees.md, "Położenie"). */
  readonly worktreeRoots: WorktreeRoots;
  readonly worktreeDiscovery = new WorktreeDiscovery();
  /** Attachments being fetched (FetchBlob), by request id. */
  readonly fetches = new Map<
    string,
    { chunks: Uint8Array[]; resolve: (data: Uint8Array) => void; reject: (error: Error) => void }
  >();

  constructor(options: WorkerHostOptions) {
    this.#memoryPressure = options.memoryPressure ?? createWindowsMemoryPressure(options.log ?? console.warn);
    this.acpRegistry = options.acpRegistry ?? new AcpRegistry();
    this.options = options;
    this.pricing = new OpenAiPricingCatalog(options.dataDir);
    this.xaiPricing = new XaiPricingCatalog(options.dataDir);
    this.antigravityPricing = new AntigravityPricing(options.dataDir);
    this.secrets = new ThreadSecretFiles(options.dataDir);
    const claude = deviceClaudeHome(process.env);

    this.deviceHomes = options.deviceHomes ?? {
      claude,
      claudeSecureStorage: process.env["CLAUDE_SECURESTORAGE_CONFIG_DIR"] ?? process.env["CLAUDE_CONFIG_DIR"] ?? "",
      codex: deviceCodexHome(process.env),
      antigravity: defaultAntigravityHome(),
      gemini: dirname(defaultAntigravityHome()),
      ...piImportHomes(homedir(), process.env),
      t3: t3ImportHome(homedir(), process.env),
      grok: process.env["GROK_HOME"] || join(homedir(), ".grok"),
      ...(process.env["GROK_AUTH_PATH"] && { grokAuthPath: process.env["GROK_AUTH_PATH"] }),
      agents: join(homedir(), ".agents", "skills"),
      // Claude keeps `.claude.json` beside its default home (`~`); with CLAUDE_CONFIG_DIR it is inside that.
      claudeAccount: homedir(),
    };
    this.worktreeRoots = options.worktreeRoots ?? resolveWorktreeRoots({ dataDir: options.dataDir, home: "" });
    this.files = new AttachmentFiles(options.dataDir);

    const localTempRoot =
      options.localWorker && process.platform === "win32"
        ? windowsLocalTempRoot(process.env["LOCALAPPDATA"], homedir())
        : undefined;

    this.imageExports = new ThreadImageExports(this.files.root, localTempRoot);
    this.previews = new PreviewStore(options.dataDir);
    this.imports = new WorkerImport({
      dataDir: options.dataDir,
      homes: () => ({
        ...this.deviceHomes,
        grok: this.deviceHomes.grok ?? join(homedir(), ".grok"),
        // `~/.agents` of the device (its `skills/` is deviceHomes.agents); none when the homes are given (tests).
        ...(this.deviceHomes.agents && { agents: dirname(this.deviceHomes.agents) }),
        ...(!options.deviceHomes && { claudeDefault: join(homedir(), ".claude") }),
      }),
      config: () => this.config,
    });
  }

  cancelLinkRequests() {
    // These transient commands can only report to the link that requested them.
    for (const abort of this.generationRequests.values()) abort.abort();
    this.voice.close();

    // The redelivered StartTurn asks again on the next link.
    for (const [id, fetch] of this.fetches) {
      this.fetches.delete(id);
      fetch.reject(new AttachmentError("the gateway link closed while an attachment was on its way", false));
    }
  }

  get memoryPressure(): boolean {
    return this.#memoryPressure?.blocked() ?? false;
  }

  requireMemoryForNewWork(): void {
    if (this.memoryPressure)
      throw new CommandError(
        WORKER_MEMORY_PRESSURE,
        "The worker is low on available memory. Try again when more memory is available.",
        false,
      );
  }
}
