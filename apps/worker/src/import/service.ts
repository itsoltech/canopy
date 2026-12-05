import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ImportScanSchema, type ImportRootSchema, type ImportProject, type ImportScan } from "@canopy/contracts";
import { importAgentClis } from "@canopy/domain/import-look";
import type { AppliedConfig } from "../config/remote.ts";
import { providerConfigurationPath } from "../providers/claude/configuration-homes.ts";
import { collectLibrary } from "./library-collect.ts";
import { librarySkillDirectories, type LibraryRoot } from "./skill-directories.ts";
import type { LibraryItemInit } from "./library-scan.ts";
import { loadMasker, type Masker } from "./masking.ts";
import { scanClaude } from "./scan-claude.ts";
import { scanCodex } from "./scan-codex.ts";
import { scanAntigravity } from "./scan-antigravity.ts";
import { scanPi } from "./scan-pi.ts";
import { scanT3 } from "./scan-t3.ts";
import { scanGrok } from "./scan-grok.ts";
import type { ScanContext, SummaryInit } from "./scan-types.ts";
import { importKey, rootId, type AgentCli, type ImportRootPath } from "./source-key.ts";

/** Limits of one scan (docs/import.md, "Limity"). */
export const SCAN_LIMITS = { maxThreads: 20_000, millisPerCli: 20_000, totalMillis: 100_000 } as const;

const PI_CLIS = ["pi", "oh-my-pi"] as const;

const SCANNERS = {
  claude: scanClaude,
  codex: scanCodex,
  grok: scanGrok,
  antigravity: scanAntigravity,
};

export interface ImportHomes {
  readonly claude: string;
  /** Also scan the standard ~/.claude when the worker detects a custom CLAUDE_CONFIG_DIR. */
  readonly claudeDefault?: string;
  readonly codex: string;
  readonly grok: string;
  readonly antigravity?: string;
  readonly t3?: string;
  /** agy's global configuration and rules, beside its CLI home. */
  readonly gemini?: string;
  readonly pi?: string;
  readonly "oh-my-pi"?: string;
  readonly piSessions?: string;
  readonly ompSessions?: string;
  /** `~/.agents`: skills the device's CLIs share (Codex reads `skills/` there); library items only. */
  readonly agents?: string;
  /** The directory of Claude's `.claude.json` (MCP servers) when it is not the Claude home itself (`~`). */
  readonly claudeAccount?: string;
}

type RootInit = MessageInitShape<typeof ImportRootSchema>;

type SourcePath = { readonly path: string; readonly expand: boolean };

/**
 * The worker side of the CLI import (docs/import.md). Roots come only from this worker: the device owner's CLI
 * homes and the home paths of its provider instances. Nothing here writes to them.
 */
export class WorkerImport {
  readonly #dataDir: string;
  readonly #homes: () => ImportHomes;
  readonly #config: () => AppliedConfig | undefined;
  #key: Buffer | undefined;

  constructor(options: {
    dataDir: string;
    homes: () => ImportHomes;
    config: () => AppliedConfig | undefined;
    /** A key kept in memory only (read-only checks); default: `<data_dir>/import/key`. */
    key?: Buffer;
  }) {
    this.#dataDir = options.dataDir;
    this.#key = options.key;
    this.#homes = options.homes;
    this.#config = options.config;
  }

  /** Manifest of a native copy: what an import wrote into a private home (docs/import.md, "Kontynuacja"). */
  copyManifest(agentCli: string, profileId: string, sessionId: string): string {
    return join(this.#dataDir, "import", "copies", `${agentCli}-${profileId || "native"}-${sessionId}.json`);
  }

  /** An existing manifest owns the private copy until the user explicitly removes that import. */
  hasCopyManifest(agentCli: string, sessionId: string): boolean {
    try {
      return readdirSync(join(this.#dataDir, "import", "copies")).some(
        (name) => name.startsWith(`${agentCli}-`) && name.endsWith(`-${sessionId}.json`),
      );
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
      throw error;
    }
  }

  /** A source root intersecting a managed home blocks cleanup before a copy manifest exists. */
  hasImportRootIntersection(agentCli: AgentCli, path: string): boolean {
    try {
      const config = this.#config();

      if (!config) return true;

      const roots = this.#sourcePaths(agentCli).map(({ path, expand }) =>
        expand ? providerConfigurationPath(path) : path,
      );

      return roots.some(
        (root) => intersects(resolve(path), resolve(root)) || intersects(cleanupRoot(path), cleanupRoot(root)),
      );
    } catch {
      return true;
    }
  }

  get key(): Buffer {
    this.#key ??= importKey(this.#dataDir);

    return this.#key;
  }

  /** Existing CLI homes, by real path and without duplicates; plus the ones that are missing (with a problem). */
  roots(only: readonly string[] = [], purpose: "history" | "library" = "history") {
    const config = this.#config();
    const roots: ImportRootPath[] = [];
    const listed: RootInit[] = [];
    const seen = new Set<string>();

    for (const cli of importAgentClis) {
      if (only.length > 0 && !only.includes(cli)) continue;

      const cliVersion = cli === "t3" || cli === "pi" || cli === "oh-my-pi" ? "" : (config?.[cli].version ?? "");

      for (const candidate of this.#sourcePaths(cli, purpose)) {
        let path = candidate.path;

        if (candidate.expand) {
          try {
            path = providerConfigurationPath(path);
          } catch {
            listed.push({
              id: "",
              agentCli: cli,
              path,
              cliVersion,
              problem: "Invalid directory",
            });
            continue;
          }
        }

        const real = realDirectory(path);

        if (!real) {
          if (!seen.has(`${cli}\0${path}`))
            listed.push({
              id: "",
              agentCli: cli,
              path,
              cliVersion,
              problem: candidate.expand
                ? "Cannot read this directory. Check its path and permissions."
                : "Directory not found",
            });
          seen.add(`${cli}\0${path}`);
          continue;
        }

        if (seen.has(`${cli}\0${real}`)) continue;
        seen.add(`${cli}\0${real}`);
        const root = { id: rootId(this.key, cli, real), agentCli: cli, path: real };
        roots.push(root);
        listed.push({ id: root.id, agentCli: cli, path: real, cliVersion, problem: "" });
      }
    }

    return { roots, listed };
  }

  #sourcePaths(cli: AgentCli, purpose: "history" | "library" = "history"): SourcePath[] {
    const homes = this.#homes();
    const home = homes[cli];

    if (cli === "t3") return home ? [{ path: home, expand: false }] : [];

    if (cli === "pi" || cli === "oh-my-pi") {
      const sessions = cli === "pi" ? homes.piSessions : homes.ompSessions;
      const path = purpose === "library" ? home : (sessions ?? (home && join(home, "sessions")));

      return path ? [{ path, expand: false }] : [];
    }

    const paths: SourcePath[] = home ? [{ path: home, expand: false }] : [];

    const applied = this.#config();

    if (cli === "claude") {
      if (homes.claudeDefault && homes.claudeDefault !== home) paths.push({ path: homes.claudeDefault, expand: false });

      for (const path of applied?.importClaudeConfigDirs ?? []) paths.push({ path, expand: true });
    }

    for (const { config } of applied?.profiles ?? []) {
      if (!(config.providers ?? ["claude", "codex"]).includes(cli)) continue;
      const runtime = config.runtime;

      if (runtime?.homePath) paths.push({ path: runtime.homePath, expand: false });

      if (cli === "claude" && runtime?.userConfiguration?.sourcePath)
        paths.push({ path: runtime.userConfiguration.sourcePath, expand: true });
    }

    return paths;
  }

  /** `~/.agents` of this device as a library root (Codex's shared skills), when it exists. */
  agentsRoot(): ImportRootPath | undefined {
    const path = this.#homes().agents;
    const real = path ? realDirectory(path) : undefined;

    return real ? { id: rootId(this.key, "codex", real), agentCli: "codex", path: real } : undefined;
  }

  /** The directory of `~/.claude.json`, as a root for its MCP servers only (see libraryPlace). */
  accountRoot(): ImportRootPath | undefined {
    const path = this.#homes().claudeAccount;
    const real = path ? realDirectory(path) : undefined;

    return real ? { id: rootId(this.key, "claude", `${real}#account`), agentCli: "claude", path: real } : undefined;
  }

  /** agy's shared GEMINI.md and config/skills live in its Gemini directory. */
  geminiRoot(): ImportRootPath | undefined {
    const path = this.#homes().gemini;
    const real = path ? realDirectory(path) : undefined;

    return real
      ? { id: rootId(this.key, "antigravity", `${real}#gemini`), agentCli: "antigravity", path: real }
      : undefined;
  }

  /** Trusted roots where the library scan can issue keys. */
  libraryRoots(): LibraryRoot[] {
    const shared = this.agentsRoot();
    const account = this.accountRoot();

    const gemini = this.geminiRoot();

    return [
      ...this.roots([], "library").roots.map((root) => ({ ...root, kind: "home" as const })),
      ...(shared ? [{ ...shared, kind: "agents" as const }] : []),
      ...(account ? [{ ...account, kind: "account" as const }] : []),
      ...(gemini ? [{ ...gemini, kind: "gemini" as const }] : []),
    ];
  }

  /** The CLI of the root a source key names ("" when the root is unknown here). */
  agentCliOf(sourceKey: string): AgentCli | "" {
    const id = sourceKey.split(".")[0];

    return this.roots().roots.find((r) => r.id === id)?.agentCli ?? "";
  }

  masker(roots: readonly ImportRootPath[]): Masker {
    const extra = (this.#config()?.profiles ?? []).flatMap((p) => (p.config.env ?? []).map((v) => v.value));

    const homes = roots.filter((root) => root.agentCli !== "pi" && root.agentCli !== "oh-my-pi");

    return loadMasker([...homes, ...this.roots(PI_CLIS, "library").roots], extra, homedir());
  }

  #scanLibrary(agentClis: readonly string[], masker: Masker, listed: RootInit[]): LibraryItemInit[] {
    const includes = (cli: AgentCli) => !agentClis.length || agentClis.includes(cli);
    const items: LibraryItemInit[] = [];
    const listedIds = new Set(listed.map((root) => root.id));

    const roots = this.libraryRoots();
    const directories = librarySkillDirectories(roots);
    const sharedRoot = roots.find((root) => root.kind === "agents");
    const sharedDirectory = sharedRoot && directories.get(join(sharedRoot.path, "skills"))?.path;

    for (const root of roots) {
      if (!includes(root.agentCli)) continue;
      const found = collectLibrary(root, this.key, masker, directories, sharedDirectory);
      items.push(...found);

      if ((found.length || root.kind === "agents") && !listedIds.has(root.id)) {
        listed.push({ id: root.id, agentCli: root.agentCli, path: root.path });
        listedIds.add(root.id);
      }
    }

    const shared = this.#homes().agents;

    if (includes("codex") && shared && !roots.some((root) => root.kind === "agents"))
      listed.push({ id: "", agentCli: "codex", path: shared, problem: "Directory not found" });

    return items;
  }

  async scan(agentClis: readonly string[], now = Date.now): Promise<ImportScan> {
    // Leave time to return partial results before the gateway's scan timeout.
    const scanDeadline = now() + SCAN_LIMITS.totalMillis;
    const { roots, listed } = this.roots(agentClis);
    // Secrets of every CLI home count: a Codex token may appear in a Claude session.
    const masker = this.masker(this.roots().roots);
    const threads: SummaryInit[] = [];
    const projects: ImportProject[] = [];
    const library = this.#scanLibrary(agentClis, masker, listed);

    let truncated = false;
    let skipped = 0;
    // Many sessions share a directory: each is checked once per scan.
    const known = new Map<string, boolean>();

    const exists = (path: string) => {
      let found = known.get(path);

      if (found === undefined) known.set(path, (found = existsSync(path)));

      return found;
    };

    // Pi and Oh My Pi honor the same explicit session-directory override.
    const piRoots = this.roots(PI_CLIS).roots;
    const samePiSessions = piRoots.length === 2 && piRoots[0]?.path === piRoots[1]?.path;

    for (const root of roots) {
      const deadline = Math.min(scanDeadline, now() + SCAN_LIMITS.millisPerCli);

      const context: ScanContext = {
        key: this.key,
        masker,
        exists,
        skipped: 0,
        full: (sourceLimitReached = false) => {
          const full = sourceLimitReached || threads.length >= SCAN_LIMITS.maxThreads || now() > deadline;
          truncated ||= full;

          return full;
        },
      };

      const found =
        root.agentCli === "pi" || root.agentCli === "oh-my-pi"
          ? scanPi(root, context, samePiSessions)
          : root.agentCli === "t3"
            ? scanT3(root, context, projects)
            : SCANNERS[root.agentCli](root, context);

      for (const thread of found) {
        threads.push(thread);

        // A long scan must not hold up the gateway link (heartbeats, other commands).
        if (threads.length % 50 === 0) await Bun.sleep(0);
      }

      skipped += context.skipped;
    }

    return create(ImportScanSchema, { roots: listed, threads, truncated, skipped, library, projects });
  }
}

function intersects(first: string, second: string): boolean {
  if (!isAbsolute(first) || !isAbsolute(second)) return true;
  const left = relative(first, second);
  const right = relative(second, first);

  return (
    left === "" ||
    right === "" ||
    (!left.startsWith(`..${sep}`) && left !== "..") ||
    (!right.startsWith(`..${sep}`) && right !== "..")
  );
}

function cleanupRoot(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return resolve(path);
    throw error;
  }
}

function realDirectory(path: string): string | undefined {
  try {
    const real = realpathSync(path);

    return statSync(real).isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
}
