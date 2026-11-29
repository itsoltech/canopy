import { createHash } from "node:crypto";
import { basename, isAbsolute } from "node:path";
import { CliInstallMethod, Provider, type InstallCli } from "@canopy/contracts";
import { acpPresetForCommand, ACP_REGISTRY_INSTALL_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { isAcpUpdate, parsePiAcpVersion, reachedAcpVersion, validAcpVersion } from "@canopy/domain/acp-agent-versions";
import { processGovernor } from "@canopy/process-governor";
import { AcpRegistry, inspectManagedAcp } from "../acp-registry/index.ts";
import type { ProfileStatus } from "../providers/profiles.ts";
import { AcpLatest } from "./acp-latest.ts";
import { inspectNativeAcp, type NativeAcpTool } from "./acp-native.ts";
import type { CliProbe } from "./discovery.ts";
import { CliRefused, type InstallAction, type ToolEntry } from "./install-action.ts";

interface Profile {
  readonly id: string;
  readonly label: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly executable: string;
  readonly piPackageDir?: string;
  readonly problem: string;
  readonly binding: string;
  readonly lifetime: AbortController;
}

interface AcpTarget extends NativeAcpTool {
  readonly agentId: string;
  readonly path: string;
  readonly resolvedPath: string;
  readonly source: string;
}

export interface AcpCliOptions {
  readonly dataDir: string;
  readonly probe: CliProbe;
  readonly registry?: Pick<AcpRegistry, "latest" | "update">;
}

const digest = (values: readonly unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");

const changed = () =>
  new CliRefused("CLI_SOURCE_CHANGED", "The ACP instance or its update source changed. Check for updates again.");

/** Only applied profiles with a verified receipt or a recognized installation have an update source. */
export class AcpClis {
  #profiles = new Map<string, Profile>();
  readonly #latest: AcpLatest;
  readonly #registry: Pick<AcpRegistry, "latest" | "update">;
  readonly #revisions = new Map<string, number>();

  constructor(
    readonly options: AcpCliOptions,
    readonly now: () => number,
  ) {
    this.#latest = new AcpLatest(options.dataDir, now);
    this.#registry = options.registry ?? new AcpRegistry();
  }

  configure(statuses: readonly ProfileStatus[]) {
    const profiles = new Map<string, Profile>();

    for (const { config, resolved, problem } of statuses) {
      if (config.disabled || !config.providers?.includes("acp")) continue;
      const command = config.runtime?.executablePath ?? "";
      const args = config.runtime?.launchArgs ?? [];
      const executable = resolved?.runtime.executablePath ?? "";
      const piPackageDir = resolved?.env["PI_ACP_PI_PACKAGE_DIR"];
      // A managed release may switch its active executable. Its original absolute path is the durable selection.
      const binding = digest([command, args, executable && (isAbsolute(command) ? command : executable), piPackageDir]);
      const old = this.#profiles.get(config.id);
      profiles.set(config.id, {
        id: config.id,
        label: config.displayName || config.id,
        command,
        args,
        executable,
        binding,
        problem: problem ?? "",
        ...(piPackageDir && { piPackageDir }),
        lifetime: old?.binding === binding ? old.lifetime : new AbortController(),
      });
    }

    for (const old of this.#profiles.values()) {
      if (old.lifetime !== profiles.get(old.id)?.lifetime) old.lifetime.abort();
    }

    const hadProfiles = this.#profiles.size > 0;
    this.#profiles = profiles;

    for (const id of this.#revisions.keys()) if (!profiles.has(id)) this.#revisions.delete(id);

    return hadProfiles || profiles.size > 0;
  }

  close() {
    for (const profile of this.#profiles.values()) profile.lifetime.abort();
  }

  runtimeRevision(id: string) {
    return this.#revisions.get(id) ?? 0;
  }

  async #discover(profile: Profile): Promise<AcpTarget> {
    const { command, args, executable } = profile;
    const absolute = isAbsolute(command);
    const name = absolute ? basename(command) : command;
    const canonical = acpPresetForCommand(command, args);

    const preset =
      canonical ??
      acpPresetForCommand(
        this.options.probe.platform === "win32" ? name.replace(/\.(?:cmd|bat|exe)$/i, "") : name,
        args,
      );

    const unknown = {
      agentId: canonical?.id ?? "",
      path: executable,
      resolvedPath: executable ? (this.options.probe.realpath(executable) ?? "") : "",
      source: "",
      version: "",
      method: executable ? CliInstallMethod.OTHER : CliInstallMethod.NOT_INSTALLED,
      detail: profile.problem || "This installation has no verified update source.",
    };

    if (!executable || !isAbsolute(executable) || profile.lifetime.signal.aborted) return unknown;

    const managed = absolute && inspectManagedAcp(this.options.dataDir, command);

    if (managed) {
      const { agentId, version, executablePath } = managed;

      return {
        agentId,
        version,
        path: command,
        resolvedPath: this.options.probe.realpath(executablePath) ?? executablePath,
        method: CliInstallMethod.ACP_REGISTRY,
        resource: "tool:acp:" + digest([command]),
        source: digest(["registry", agentId, command, args]),
        latest: (signal) => this.#registry.latest(agentId, signal),
        update: (target, signal) => this.#registry.update(this.options.dataDir, command, target, signal),
      };
    }

    if (!preset) return unknown;

    const native = await inspectNativeAcp(
      preset.id,
      executable,
      this.options.probe,
      profile.piPackageDir,
      this.#registry,
    ).catch(() => undefined);

    if (!native || (!canonical && (!native.latest || !validAcpVersion(preset.id, native.version)))) return unknown;

    return {
      ...native,
      agentId: preset.id,
      path: executable,
      resolvedPath: unknown.resolvedPath,
      source: native.latest
        ? digest([
            "native",
            preset.id,
            profile.binding,
            native.method,
            native.resource,
            native.packageName,
            native.packageRoot,
            preset.id === "pi" && !!parsePiAcpVersion(native.version),
          ])
        : "",
    };
  }

  async entries(): Promise<ToolEntry[]> {
    return Promise.all(
      [...this.#profiles.values()].map(async (profile) => {
        const target = await this.#discover(profile);

        return {
          provider: Provider.ACP,
          toolId: profile.id,
          label: profile.label,
          agentId: target.agentId,
          method: target.method,
          version: target.version,
          path: target.path,
          resolvedPath: target.resolvedPath,
          configuredPath: isAbsolute(profile.command),
          manualCommand: target.manualCommand ?? "",
          detail: target.detail ?? "",
          installable: !!target.update && !!target.resource,
          installResource: target.resource ?? "",
          updateSource: target.source,
          ...this.#latest.fields(target.source, target.agentId),
        };
      }),
    );
  }

  nextCheck(entries: readonly ToolEntry[], minutes: number): number | undefined {
    let next: number | undefined;

    for (const entry of entries) {
      if (!entry.updateSource) continue;
      const due = this.#latest.dueAt(entry.updateSource, minutes);

      if (next === undefined || due < next) next = due;
    }

    return next;
  }

  async checkUpdates(automatic?: { minutes: number; signal: AbortSignal }) {
    await Promise.all(
      [...this.#profiles.values()].map(async (profile) => {
        const target = await this.#discover(profile);

        if (!target.latest || !target.source) return;

        if (automatic && this.#latest.dueAt(target.source, automatic.minutes) > this.now()) return;

        const signal = automatic
          ? AbortSignal.any([profile.lifetime.signal, automatic.signal])
          : profile.lifetime.signal;

        await this.#latest.check(target.agentId, target.source, target.latest, signal);
      }),
    );
  }

  async #selected(profile: Profile, command: InstallCli) {
    if (profile.lifetime.signal.aborted || !command.expectedSource) throw changed();
    const target = await this.#discover(profile);

    if (profile.lifetime.signal.aborted || target.source !== command.expectedSource) throw changed();
    const { agentId, version, update, resource } = target;

    if (!update || !resource)
      throw new CliRefused("CLI_MANAGED_EXTERNALLY", "This ACP installation has no supported update recipe.");

    if (!validAcpVersion(agentId, command.version))
      throw new CliRefused("INVALID_VERSION", "Choose an exact version for this ACP agent.");

    if (!validAcpVersion(agentId, version))
      throw new CliRefused("CLI_VERSION_UNKNOWN", "Could not verify the installed version of this ACP agent.");

    if (reachedAcpVersion(agentId, version, command.version))
      throw new CliRefused("CLI_ALREADY_CURRENT", "This ACP agent has already reached the requested version.");

    if (!isAcpUpdate(agentId, version, command.version))
      throw new CliRefused("INVALID_VERSION", "Choose a newer version for this ACP agent.");

    return { version, update, resource, method: target.method };
  }

  async prepare(command: InstallCli): Promise<InstallAction> {
    const profile = this.#profiles.get(command.toolId);

    if (!profile?.executable) throw changed();
    const before = await this.#selected(profile, command);

    return {
      label: profile.label,
      previousVersion: before.version,
      resource: before.resource,
      run: async (onLines) => {
        // Another profile may have updated this same installation while it held the shared resource.
        processGovernor.invalidate();

        const selected = await this.#selected(profile, command).catch((error) => {
          if (error instanceof CliRefused && error.code === "CLI_ALREADY_CURRENT") return undefined;
          throw error;
        });

        if (!selected) return;
        const signal = AbortSignal.any([profile.lifetime.signal, AbortSignal.timeout(ACP_REGISTRY_INSTALL_TIMEOUT_MS)]);
        signal.throwIfAborted();
        onLines(["Updating the ACP agent to " + command.version + "."]);
        await selected.update(command.version, signal, onLines);
        processGovernor.invalidate();

        const active = this.options.probe.realpath(profile.executable);

        for (const current of this.#profiles.values()) {
          const affected =
            selected.method === CliInstallMethod.ACP_REGISTRY
              ? current.command === profile.command
              : current.executable === profile.executable ||
                (current.executable && active && this.options.probe.realpath(current.executable) === active);

          if (affected) this.#revisions.set(current.id, this.runtimeRevision(current.id) + 1);
        }
      },
    };
  }
}
