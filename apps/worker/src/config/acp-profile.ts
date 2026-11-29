import { DeviceLogin, type ProviderConfig } from "@canopy/contracts";
import { resolveAcpExecutable, validAcpExecutable } from "../cli-tools/acp-executable.ts";
import { managedAcpProfile } from "../acp-registry/managed.ts";
import type { ProfileStatus, ProviderProfileConfig } from "../providers/profiles.ts";
import type { ProviderRuntime } from "./remote.ts";

export function acpProfileProblem(config: ProviderProfileConfig): string | undefined {
  const runtime = config.runtime;

  if (config.kind !== "native") return "ACP agents require a native instance.";

  if (!runtime?.executablePath || runtime.executablePath.length > 1024 || !validAcpExecutable(runtime.executablePath))
    return "Choose the ACP agent’s executable in PATH or enter its absolute path.";

  if (
    runtime.ownLogin ||
    runtime.homePath ||
    runtime.shadowHomePath ||
    runtime.userConfiguration ||
    runtime.claudeSettings ||
    runtime.codexSettings ||
    runtime.grokSettings
  )
    return "Configure the ACP agent with its executable, arguments and environment. Its CLI manages login and settings.";

  const args = runtime.launchArgs ?? [];

  if (args.length > 64 || args.some((arg) => arg.length > 1024 || arg.includes("\0")))
    return "Use up to 64 launch arguments of up to 1024 characters each, without NUL characters.";

  return undefined;
}

/** Each ACP profile supplies a different program. Only the login policy applies to the whole provider. */
export function acpRuntime(config: ProviderConfig | undefined): ProviderRuntime {
  const linkDeviceLogin =
    !config || config.deviceLogin === DeviceLogin.UNSPECIFIED || config.deviceLogin === DeviceLogin.LINK;

  if (!config?.enabled) return { enabled: false, linkDeviceLogin, problem: "disabled in configuration" };

  if (!linkDeviceLogin)
    return { enabled: false, linkDeviceLogin, problem: "Enable device login to run a configured ACP agent." };

  if (config.executablePath || config.requiredVersion)
    return { enabled: false, linkDeviceLogin, problem: "Configure the executable on each ACP agent instance." };

  return { enabled: true, linkDeviceLogin };
}

export function inspectAcpProfile(
  status: ProfileStatus,
  runtime: ProviderRuntime,
  path: string | undefined,
  dataDir?: string,
): ProfileStatus {
  const { config, resolved } = status;

  if (!resolved) return status;

  if (!runtime.enabled) return { config, problem: runtime.problem ?? "ACP agents are disabled." };
  const saved = resolved.runtime.executablePath ?? "";
  const managed = dataDir ? managedAcpProfile(dataDir, saved) : undefined;

  if (managed && "problem" in managed) return { config, problem: managed.problem };
  const found = resolveAcpExecutable(managed?.executablePath ?? saved, path);

  if (!found) return { config, problem: "The configured ACP agent executable was not found or is not executable." };

  return {
    config,
    resolved: { ...resolved, runtime: { ...resolved.runtime, executablePath: found.executable } },
    executableRevision: found.revision,
    ...(managed && { version: managed.version }),
  };
}
