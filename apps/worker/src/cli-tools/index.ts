import type { MessageInitShape } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import {
  Provider,
  type CliInstallProgressSchema,
  type CliInstallStatusSchema,
  type CliToolsReportSchema,
  type InstallCli,
} from "@canopy/contracts";
import { processGovernor } from "@canopy/process-governor";
import { UpdateCheckTimer, type CheckClock } from "@canopy/domain/update-checks";
import { registryHost } from "../acp-registry/host.ts";
import type { ProfileStatus } from "../providers/profiles.ts";
import { AcpClis, type AcpCliOptions } from "./acp-updates.ts";
import { BuiltInClis, type BuiltInCliOptions } from "./built-in.ts";
import { cliOf } from "./discovery.ts";
import { AcpInstallScopes, sameInstallation, sharedResource, type AcpScope } from "./acp-scopes.ts";
import { validTarget } from "./recipes.ts";
import { CliRefused, type InstallAction, type ToolEntry } from "./install-action.ts";

export { findCli } from "./discovery.ts";

export { CliRefused } from "./install-action.ts";

type ReportInit = MessageInitShape<typeof CliToolsReportSchema>;

type StatusInit = MessageInitShape<typeof CliInstallStatusSchema>;

type ProgressInit = MessageInitShape<typeof CliInstallProgressSchema>;

function installRunning(sameTarget: boolean): CliRefused {
  return new CliRefused(
    sameTarget ? "CLI_INSTALL_SAME_TARGET_RUNNING" : "CLI_INSTALL_RUNNING",
    "This agent CLI is already being installed. Wait for it to finish.",
  );
}

export interface CliToolsOptions extends BuiltInCliOptions, AcpCliOptions {
  readonly checkClock?: CheckClock;
  send(report: ReportInit): void;
  progress(progress: ProgressInit): void;
  /** Running turns and turns being admitted on this worker. */
  busy(provider: Provider, profileId?: string): number;
  installed(): Promise<void>;
  log(message: string): void;
}

const keyOf = (provider: Provider, toolId = "") => provider + "/" + toolId;

export class CliTools {
  readonly #builtIn: BuiltInClis;
  readonly #acp: AcpClis;
  readonly #scopes: AcpInstallScopes;
  readonly #checks: UpdateCheckTimer;
  #acpDeadline: { at: number; cancel(): void } | undefined;
  #automatic: AbortController | undefined;
  readonly #linuxMusl: boolean;
  #interval: number | undefined;
  readonly #status = new Map<string, { source: string; status: StatusInit }>();
  readonly #installing = new Map<
    string,
    { provider: Provider; toolId: string; resource: string; scope?: AcpScope; done: Promise<void> }
  >();
  readonly #starting = new Map<string, { command: InstallCli; done: Promise<void> }>();
  #last: ReportInit | undefined;
  #discovering: Promise<ReportInit> | undefined;
  #revision = 0;
  #configVersion = 0n;

  constructor(readonly options: CliToolsOptions) {
    this.#builtIn = new BuiltInClis(options);
    this.#checks = new UpdateCheckTimer(options.checkClock);
    this.#acp = new AcpClis(options, () => this.#checks.clock.now());
    this.#scopes = new AcpInstallScopes(
      options.probe,
      () => this.#acp.entries(),
      (id) => options.busy(Provider.ACP, id) > 0,
    );
    this.#linuxMusl = options.probe.platform === "linux" && registryHost().target?.endsWith("-musl") === true;
  }

  get last(): ReportInit | undefined {
    return this.#last;
  }

  configure(version: bigint, profiles: readonly ProfileStatus[], minutes: number) {
    if (this.#interval !== minutes) {
      this.#interval = minutes;
      this.#schedule(minutes);
      this.#acpDeadline?.cancel();
      this.#acpDeadline = undefined;
      this.#automatic?.abort();
    }

    this.#configVersion = version;
    this.#revision++;
    this.#scopes.invalidate();

    return this.#acp.configure(profiles);
  }

  acpRuntimeRevision(id: string) {
    return this.#acp.runtimeRevision(id);
  }

  async close() {
    this.#checks.stop();
    this.#acpDeadline?.cancel();
    this.#acpDeadline = undefined;
    this.#automatic?.abort();
    this.#interval = undefined;
    this.#acp.close();
    await this.settled(Provider.ACP);
  }

  #schedule(minutes: number) {
    this.#checks.start(minutes, this.#checks.clock.now(), async () => {
      await this.report().catch(() => undefined);
    });
  }

  /** An explicit check starts the next interval from now. Ordinary local probes keep the timer intact. */
  async checkUpdates() {
    if (this.#interval !== undefined) this.#schedule(this.#interval);
    await this.#acp.checkUpdates();
    this.#revision++;

    return this.report();
  }

  /** Each release source keeps its own deadline, including across worker restarts and unrelated config changes. */
  #scheduleAcp(entries: readonly ToolEntry[]) {
    const minutes = this.#interval;

    if (!minutes || this.#automatic) return;
    const at = this.#acp.nextCheck(entries, minutes);

    if (at === this.#acpDeadline?.at) return;
    this.#acpDeadline?.cancel();
    this.#acpDeadline = undefined;

    if (at === undefined) return;

    const cancel = this.#checks.clock.schedule(
      () => {
        this.#acpDeadline = undefined;
        const automatic = new AbortController();
        this.#automatic = automatic;
        void this.#acp
          .checkUpdates({ minutes, signal: automatic.signal })
          .finally(() => {
            this.#automatic = undefined;
            this.#revision++;

            if (this.#interval !== undefined) void this.report().catch(() => undefined);
          })
          .catch(() => {});
      },
      Math.max(0, at - this.#checks.clock.now()),
    );

    this.#acpDeadline = { at, cancel };
  }

  /** Local discovery never looks up releases. A newer config or installer invalidates old in-flight results. */
  async report(): Promise<ReportInit> {
    this.#discovering ??= (async () => {
      try {
        for (;;) {
          const revision = this.#revision;
          const configVersion = this.#configVersion;
          const [native, acp] = await Promise.all([this.#builtIn.entries(), this.#acp.entries()]);

          if (revision !== this.#revision) continue;
          this.#scopes.observe(acp);

          const report: ReportInit = {
            tools: [...native, ...acp].map((entry) => this.#entry(entry)),
            os: this.options.probe.platform,
            linuxMusl: this.#linuxMusl,
            arch: process.arch,
            checkedAt: timestampNow(),
            configVersion,
          };

          this.#last = report;
          this.#scheduleAcp(acp);
          this.options.send(report);

          return report;
        }
      } finally {
        this.#discovering = undefined;
      }
    })();

    return this.#discovering;
  }

  #entry(entry: ToolEntry): ToolEntry {
    const stored = this.#status.get(keyOf(entry.provider ?? Provider.UNSPECIFIED, entry.toolId));
    const source = entry.updateSource ?? "";

    return {
      ...entry,
      installResource: sharedResource(entry.installResource ?? "", this.options.probe),
      ...(stored?.source === source && { install: stored.status }),
    };
  }

  /** New turns wait for every reserved install of their provider, including runtime reconfiguration. */
  forgetIdleAcp(profileId: string) {
    this.#scopes.forgetIdle(profileId);
  }

  async settled(provider: Provider, profileId?: string): Promise<void> {
    for (;;) {
      const revision = this.#revision;
      const scope = provider === Provider.ACP && profileId ? await this.#scopes.hold(profileId) : undefined;

      if (revision !== this.#revision) continue;

      const pending = [...this.#installing.values()].filter(
        (item) =>
          item.provider === provider &&
          (!scope || item.toolId === profileId || (item.scope && sameInstallation(scope, item.scope))),
      );

      if (!pending.length) return;
      await Promise.all(pending.map((item) => item.done));
    }
  }

  async start(command: InstallCli): Promise<void> {
    const { provider, toolId, version, expectedSource } = command;

    if (!command.installId) throw new CliRefused("INVALID_COMMAND", "install_id missing");

    if (provider === Provider.ACP ? !toolId || !expectedSource : !!toolId || !!expectedSource)
      throw new CliRefused("INVALID_COMMAND", "Choose a valid agent CLI on this worker.");

    if (provider !== Provider.ACP && !cliOf(provider)) throw new CliRefused("UNSUPPORTED", "unknown provider");

    const key = keyOf(provider, toolId);
    const starting = this.#starting.get(key);

    if (
      starting?.command.version === version &&
      starting.command.expectedSource === expectedSource &&
      starting.command.upgradeOnly === command.upgradeOnly
    ) {
      await starting.done;
      throw installRunning(true);
    }

    const previous = this.#status.get(key);

    if (starting || this.#installing.has(key))
      throw installRunning(
        !starting && previous?.source === expectedSource && previous.status.targetVersion === version,
      );

    const done = this.#start(key, command);
    this.#starting.set(key, { command, done });

    try {
      await done;
    } finally {
      this.#starting.delete(key);
    }
  }

  #checkBusy(provider: Provider, profileId?: string) {
    const count = this.options.busy(provider, profileId);

    if (count > 0) {
      const label = cliOf(provider)?.label ?? "ACP";
      throw new CliRefused(
        "CLI_TURNS_RUNNING",
        `${label} has ${count} running turn${count === 1 ? "" : "s"} on this worker. Try again when ${count === 1 ? "it finishes" : "they finish"}.`,
      );
    }
  }

  async #start(key: string, command: InstallCli) {
    if (command.provider !== Provider.ACP) {
      if (!validTarget(command.version))
        throw new CliRefused("INVALID_VERSION", `"${command.version}" is not a version (X.Y.Z or latest)`);

      if (command.upgradeOnly && command.version === "latest")
        throw new CliRefused("INVALID_VERSION", "A queued CLI update requires an exact version");
    }

    this.#checkBusy(command.provider, command.toolId);

    if (command.upgradeOnly || command.provider === Provider.ACP) processGovernor.invalidate();
    let action;

    try {
      const installer = command.provider === Provider.ACP ? this.#acp : this.#builtIn;
      action = await installer.prepare(command);
    } catch (error) {
      if (error instanceof CliRefused && (error.code === "CLI_ALREADY_CURRENT" || error.code === "CLI_SOURCE_CHANGED"))
        void this.report().catch(() => undefined);
      throw error;
    }

    let scope;

    if (command.provider === Provider.ACP) {
      const current = await this.#scopes.current(true);
      scope = current.get(command.toolId);

      if (!scope || scope.source !== command.expectedSource)
        throw new CliRefused(
          "CLI_SOURCE_CHANGED",
          "The ACP instance or its update source changed. Check for updates again.",
        );
      const peer = this.#scopes.busyPeer(scope, current);

      if (peer) this.#checkBusy(command.provider, peer);
    }

    this.#checkBusy(command.provider, command.toolId);
    const resource = sharedResource(action.resource, this.options.probe);
    const waiting = [...this.#installing.values()].filter((item) => item.resource === resource);

    const status: StatusInit = {
      installId: command.installId,
      state: "running",
      targetVersion: command.version,
      previousVersion: action.previousVersion,
      startedAt: timestampNow(),
    };

    this.#status.set(key, { source: command.expectedSource, status });
    const done = Promise.all(waiting.map((item) => item.done)).then(() => this.#run(key, command, action, status));
    this.#installing.set(key, {
      provider: command.provider,
      toolId: command.toolId,
      resource,
      ...(scope && { scope }),
      done,
    });
    void this.report().catch(() => undefined);
  }

  async #run(key: string, command: InstallCli, action: InstallAction, status: StatusInit) {
    const { installId, provider, toolId } = command;
    const buffer: string[] = [];

    const flush = () => {
      if (buffer.length)
        this.options.progress({ installId, provider, ...(toolId && { toolId }), lines: buffer.splice(0) });
    };

    const timer = setInterval(flush, 250);

    try {
      this.options.log(
        `Installing ${action.label} ${command.version} (was ${action.previousVersion || "not installed"}).`,
      );
      await action.run((lines) => {
        buffer.push(...lines);

        if (buffer.length >= 50) flush();
      });
      this.#status.set(key, {
        source: command.expectedSource,
        status: { ...status, state: "succeeded", finishedAt: timestampNow() },
      });
      this.options.log(action.label + " install succeeded");
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.#status.set(key, {
        source: command.expectedSource,
        status: { ...status, state: "failed", error: reason, finishedAt: timestampNow() },
      });
      this.options.log(action.label + " install failed: " + reason);
    } finally {
      clearInterval(timer);
      flush();
      this.#revision++;

      // The updated runtime must be selected before a waiting turn can use its instance.
      try {
        await this.options.installed().catch(() => {});
      } finally {
        this.#installing.delete(key);
      }

      await this.report().catch(() => undefined);
    }
  }
}
