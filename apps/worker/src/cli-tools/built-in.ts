import { join } from "node:path";
import type { InstallCli } from "@canopy/contracts";
import { reachedUpdateVersion } from "@canopy/domain/release/remote-update-state";
import { CLIS, cliOf, discoverCli, type CliName, type CliProbe, type DiscoveredCli } from "./discovery.ts";
import { runInstall } from "./installer.ts";
import { shellEnvReady } from "./shell-env.ts";
import { planRecipe, type RecipeTools } from "./recipes.ts";
import { installResource } from "./install-resource.ts";

import { CliRefused, type InstallAction, type ToolEntry } from "./install-action.ts";

export interface BuiltInCliOptions {
  readonly dataDir: string;
  readonly probe: CliProbe;
  configured(): Partial<Record<CliName, string>>;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
}

export class BuiltInClis {
  constructor(readonly options: BuiltInCliOptions) {}

  #tools(): RecipeTools {
    const { probe } = this.options;

    return {
      platform: probe.platform,
      home: probe.home,
      ...(probe.env && { env: probe.env }),
      which: (c) => probe.which(c),
    };
  }

  async #discover(spec: (typeof CLIS)[number]): Promise<DiscoveredCli> {
    await shellEnvReady();

    return discoverCli(spec, this.options.configured()[spec.name], this.options.probe);
  }

  #entry(cli: DiscoveredCli): ToolEntry {
    let plan;

    try {
      plan = planRecipe(cli, "latest", this.#tools());
    } catch {
      plan = {};
    }

    return {
      provider: cli.spec.provider,
      method: cli.method,
      path: cli.path,
      resolvedPath: cli.resolvedPath,
      version: cli.version,
      configuredPath: cli.configuredPath,
      installable: Boolean(plan.recipe),
      installResource: plan.recipe ? installResource(cli, plan.recipe) : "",
      manualCommand: plan.manualCommand ?? "",
      detail: [cli.detail, plan.detail].filter(Boolean).join(". "),
      versionError: cli.versionError ?? "",
      alternatives: (cli.alternatives ?? []).map((a) => ({ ...a })),
    };
  }

  async entries(): Promise<ToolEntry[]> {
    const found = await Promise.all(CLIS.map((spec) => this.#discover(spec)));

    return found.map((cli) => this.#entry(cli));
  }

  async prepare(command: InstallCli): Promise<InstallAction> {
    const spec = cliOf(command.provider);

    if (!spec) throw new CliRefused("UNSUPPORTED", "unknown provider");

    const before = await this.#discover(spec);

    if (command.upgradeOnly && !before.version)
      throw new CliRefused(
        "CLI_VERSION_UNKNOWN",
        `Couldn't check the installed version of ${spec.label}. Check for updates, then retry.`,
      );

    if (command.upgradeOnly && reachedUpdateVersion(before.version, command.version))
      throw new CliRefused("CLI_ALREADY_CURRENT", `${spec.label} is already up to date`);

    const plan = planRecipe(before, command.version, this.#tools());

    if (!plan.recipe) {
      const how = plan.manualCommand ? ` Run \`${plan.manualCommand}\` on the machine.` : "";
      throw new CliRefused(
        "CLI_MANAGED_EXTERNALLY",
        `${plan.managedBy ? `Managed by ${plan.managedBy}.` : (plan.detail ?? "No install recipe.")}${how}`,
      );
    }

    const recipe = plan.recipe;

    return {
      label: spec.label,
      previousVersion: before.version,
      resource: installResource(before, recipe),
      run: async (onLines) => {
        const outcome = await runInstall({
          before,
          target: command.version,
          recipe,
          tools: this.#tools(),
          workDir: join(this.options.dataDir, "cli-install"),
          rediscover: () => this.#discover(spec),
          onLines,
          ...(this.options.env && { env: this.options.env }),
          ...(this.options.timeoutMs && { timeoutMs: this.options.timeoutMs }),
        });

        if (!outcome.ok) throw new Error(outcome.error);
      },
    };
  }
}
