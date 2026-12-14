import { stableAgentToolVersion, type AgentToolPackage } from "@canopy/domain/release/agent-tools";
import { Provider } from "@canopy/contracts";

import { secureUrl } from "@canopy/updater";

import { Predicate, Schema } from "effect";

/**
 * Provider CLIs on the owner's workers (docs/provider-cli.md). Workers report what is installed and how
 * (CliToolsReport, kept in workers.capabilities.cliTools); the gateway learns the latest version of each CLI from its
 * official source, decides what may be offered, and on the owner's click sends InstallCli to the worker. Every rule
 * the UI shows is enforced here too: owner only, online, the worker has a recipe for the install method (never for
 * Homebrew, version managers or a container image), no running turns of that provider, one install at a time.
 */

/** Official sources of the latest version (plain text version, or npm dist-tags JSON). */
export const CLI_LATEST_SOURCES: Readonly<Record<CliKey | AgentToolPackage, string>> = {
  "agent-browser": "https://registry.npmjs.org/-/package/agent-browser/dist-tags",
  "agent-desktop": "https://registry.npmjs.org/-/package/agent-desktop/dist-tags",
  "agent-device": "https://registry.npmjs.org/-/package/agent-device/dist-tags",
  // The native installer's channel pointer (what `claude install latest` installs).
  claude: "https://downloads.claude.ai/claude-code-releases/latest",
  codex: "https://registry.npmjs.org/-/package/@openai/codex/dist-tags",
  // The official installer's stable channel (https://x.ai/cli/install.sh).
  grok: "https://x.ai/cli/stable",
  antigravity: "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_amd64.json",
};

export type CliKey = "claude" | "codex" | "grok" | "antigravity";

export const KEYS: readonly [CliKey, Provider][] = [
  ["claude", Provider.CLAUDE],
  ["codex", Provider.CODEX],
  ["grok", Provider.GROK],
  ["antigravity", Provider.ANTIGRAVITY],
];

export const keyOf = (provider: Provider) => KEYS.find(([, p]) => p === provider)?.[0];

export const CLI_CACHE_MS = 6 * 60 * 60_000;

export const FETCH_TIMEOUT_MS = 15_000;

export const BODY_LIMIT = 256 * 1024;

export const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface CliPlatform {
  os: string;
  arch: string;
  linux_musl: boolean;
}

export function antigravityPlatform(platform: CliPlatform) {
  const os = platform.os === "win32" ? "windows" : platform.os;
  const arch = platform.arch === "x64" ? "amd64" : platform.arch;

  if (!["linux", "darwin", "windows"].includes(os) || !["amd64", "arm64"].includes(arch)) return "";

  return `${os}_${arch}${os === "linux" && platform.linux_musl ? "_musl" : ""}`;
}

export interface CliLatestOptions {
  /** Test-only: other source URLs (a local server); never read from the environment. */
  readonly sources?: Partial<Record<CliKey | AgentToolPackage, string>>;
  readonly allowHttpForTests?: boolean;
  readonly cacheMs?: number;
}

export interface Latest {
  version: string;
  error: string;
  checkedAt: number;
}

/** Latest versions with a cache; a failed check keeps the previous version and says why. Never blocks a caller. */
export class CliLatestSource {
  readonly #options: CliLatestOptions;
  readonly #latest = new Map<CliKey, Latest>();
  #refreshing: Promise<boolean> | undefined;

  constructor(
    options: CliLatestOptions = {},
    readonly platform?: CliPlatform,
  ) {
    this.#options = options;
  }

  get(provider: Provider): Latest | undefined {
    const key = keyOf(provider);

    return key ? this.#latest.get(key) : undefined;
  }

  stale(): boolean {
    const now = Date.now();

    return KEYS.some(
      ([key]) => (this.#latest.get(key)?.checkedAt ?? 0) + (this.#options.cacheMs ?? CLI_CACHE_MS) < now,
    );
  }

  /** Checks every source (concurrent calls share one check); true when something changed. */
  refresh(): Promise<boolean> {
    this.#refreshing ??= (async () => {
      try {
        const results = await Promise.all(KEYS.map(async ([key]) => [key, await this.#check(key)] as const));
        let changed = false;

        for (const [key, result] of results) {
          const previous = this.#latest.get(key);

          const next: Latest = {
            version: result.version || previous?.version || "",
            error: result.error,
            checkedAt: Date.now(),
          };

          changed ||= previous?.version !== next.version || previous?.error !== next.error;
          this.#latest.set(key, next);
        }

        return changed;
      } finally {
        this.#refreshing = undefined;
      }
    })();

    return this.#refreshing;
  }

  async checkAgentTool(key: AgentToolPackage) {
    const result = await this.#check(key);

    return result.error || stableAgentToolVersion(result.version)
      ? result
      : { version: "", error: "The registry did not return a stable release." };
  }

  async #check(key: CliKey | AgentToolPackage): Promise<{ version: string; error: string }> {
    try {
      const allowHttp = this.#options.allowHttpForTests === true;
      const override = this.#options.sources?.[key];
      let source = override ?? CLI_LATEST_SOURCES[key];

      // A fixture may supply a literal URL or a directory of platform manifests.
      if (key === "antigravity" && this.platform && (!override || override.endsWith("/"))) {
        const platform = antigravityPlatform(this.platform);

        if (!platform) return { version: "", error: "No Antigravity release manifest for this worker platform" };
        source = new URL(`${platform}.json`, source).href;
      }

      const url = secureUrl(source, allowHttp);

      const response = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: "application/json, text/plain" },
      });

      secureUrl(response.url || url.href, allowHttp);

      if (!response.ok) return { version: "", error: `${url.host} answered ${response.status}` };
      const body = await response.text();

      if (body.length > BODY_LIMIT) return { version: "", error: `${url.host} sent an unexpected answer` };
      let version = body.trim().split("\n")[0]?.trim() ?? "";

      if (key === "antigravity" || body.trimStart().startsWith("{")) {
        const tags = Schema.decodeUnknownSync(Schema.JsonObject)(JSON.parse(body));
        const value = tags[key === "antigravity" ? "version" : "latest"];
        version = Predicate.isString(value) ? value : "";
      }

      return SEMVER.test(version) ? { version, error: "" } : { version: "", error: `${url.host} sent no version` };
    } catch (error) {
      return {
        version: "",
        error:
          error instanceof Error && error.name === "TimeoutError"
            ? "the source did not answer in time"
            : "the source could not be reached",
      };
    }
  }
}
