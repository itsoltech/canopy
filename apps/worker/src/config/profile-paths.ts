import { join, resolve } from "node:path";
import { ProviderConfigurationMode } from "@canopy/contracts";
import type { CliName } from "../cli-tools/discovery.ts";
import {
  claudeConfigurationHomes,
  claudeConfigurationHomeProblem,
  userConfigurationProblem,
} from "../providers/claude/configuration-homes.ts";
import {
  antigravityHomeProblem,
  codexCliHomeProblem,
  expandHomePath,
  providerHomeProblem,
} from "../providers/home-paths.ts";
import { claudeLoginHome } from "../providers/claude/home.ts";
import { directCodexHome } from "../providers/codex/home.ts";
import { antigravitySessionRoot } from "../providers/antigravity/home.ts";
import { loginRevision } from "../providers/account-parser.ts";
import type { ProfileStatus } from "../providers/profiles.ts";
import { defaultAntigravityHome, instanceShadowHome } from "./homes.ts";
import type { DeviceHomes } from "./remote.ts";

function unavailable(status: ProfileStatus, problem: string): ProfileStatus {
  const { resolved: _, ...rest } = status;

  return { ...rest, problem, authenticated: false };
}

/** Keep the same effective login source for downstream commands, including when a login is missing. */
export function expandClaudeLoginPath(status: ProfileStatus): ProfileStatus {
  const runtime = status.config.runtime;
  const path = runtime?.homePath && expandHomePath(runtime.homePath);

  if (!path) return status;
  const effective = { ...runtime, homePath: path };

  return {
    ...status,
    config: { ...status.config, runtime: effective },
    ...(status.resolved && { resolved: { ...status.resolved, runtime: effective } }),
  };
}

/** A bad configuration directory disables only this instance; probing never changes filesystem state. */
export function inspectProfilePaths(
  status: ProfileStatus,
  harness: CliName,
  homes: DeviceHomes | undefined,
  linkDeviceLogin: boolean,
): ProfileStatus {
  const runtime = status.config.runtime;
  const policyProblem = userConfigurationProblem(harness, runtime);

  if (policyProblem) return unavailable(status, policyProblem);

  if (!homes || harness === "grok") return status;

  try {
    const privateHome = resolve(
      instanceShadowHome(homes.dataDir, harness, status.config.id, runtime) ?? join(homes.dataDir, `${harness}-home`),
    );

    if (harness === "antigravity") {
      const deviceHome = homes.antigravity ?? defaultAntigravityHome();
      const problem = antigravityHomeProblem(runtime?.shadowHomePath || privateHome, deviceHome);

      if (problem) return unavailable(status, problem);

      return {
        ...status,
        privateHomePath: privateHome,
        sessionHomePath: antigravitySessionRoot(homes.dataDir, status.config.id),
        ...(linkDeviceLogin && { loginHomePath: deviceHome }),
      };
    }

    const loginSource =
      runtime?.homePath ||
      (harness === "claude" ? claudeLoginHome(homes.claude, homes.claudeSecureStorage) : homes.codex);

    const loginHomePath = runtime?.ownLogin || !linkDeviceLogin ? privateHome : resolve(loginSource);

    if (harness === "claude") {
      const selected = claudeConfigurationHomes(homes.dataDir, status.config.id, runtime, homes.claude);
      const problem = claudeConfigurationHomeProblem(selected, loginSource, homes.claude);

      if (problem) return unavailable(status, problem);

      return {
        ...status,
        loginHomePath,
        configurationHomePath:
          selected.userConfiguration.mode === ProviderConfigurationMode.ISOLATED
            ? selected.platformHome
            : selected.sourceHome,
        sessionHomePath: selected.home,
        privateHomePath: selected.platformHome,
      };
    }

    const cliHome = directCodexHome(status.config, linkDeviceLogin, homes.codex);

    const problem = cliHome
      ? codexCliHomeProblem(privateHome, cliHome, homes.codex)
      : providerHomeProblem(privateHome, loginSource, homes.codex);

    if (problem) return unavailable(status, problem);

    return {
      ...status,
      loginHomePath,
      ...(status.config.kind === "native" &&
        (runtime?.ownLogin || linkDeviceLogin) && { codexLoginRevision: loginRevision("codex", loginHomePath) }),
      configurationHomePath: cliHome ?? privateHome,
      sessionHomePath: cliHome ?? privateHome,
      privateHomePath: privateHome,
    };
  } catch {
    return unavailable(status, "Cannot inspect the provider directories. Check their paths and permissions.");
  }
}
