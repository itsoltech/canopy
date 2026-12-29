import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { PermissionMode, Provider, type ThreadSpec } from "@canopy/contracts";
import { harnessOf, supportsThreadPermission } from "@canopy/domain/harnesses";
import { isWithin } from "../git/worktrees.ts";
import { claudeRoleRestrictsTools } from "../providers/claude/project-agent-policy.ts";
import { codexPermissions } from "../providers/codex/permissions.ts";
import { systemSsh } from "./ssh-shell-process.ts";
import type { HostState } from "./host-state.ts";
import { startThreadShell } from "./thread-shell-process.ts";

export interface LocalPolicy {
  readonly ask: boolean;
  readonly sandbox?: { readonly executable: string; readonly profile: ":read-only" | ":workspace" };
}

export interface SshPolicy {
  readonly executable: string;
  readonly ask: boolean;
}

export interface ShellPolicy {
  readonly local: LocalPolicy | undefined;
  readonly ssh: SshPolicy | undefined;
}

/** The local sandbox cannot confine an external server. Only modes with explicit escalation or Full access can connect. */
export function shellPolicy(state: HostState, spec: ThreadSpec, mode: PermissionMode): ShellPolicy | undefined {
  if (
    !harnessOf(spec.provider) ||
    spec.browserOnly ||
    spec.sandboxProfile ||
    claudeRoleRestrictsTools(spec.agentToolPolicy) ||
    !supportsThreadPermission(spec.provider, mode)
  )
    return;

  if (mode === PermissionMode.FULL_ACCESS && state.options.fullAccess === false) return;
  const local = localPolicy(state, spec, mode);
  const full = mode === PermissionMode.FULL_ACCESS;
  const prompt = [PermissionMode.ASK, PermissionMode.ACCEPT_EDITS, PermissionMode.UNSPECIFIED].includes(mode);
  const executable = full || (prompt && state.link?.welcome.sshOwnerApprovalV1) ? systemSsh() : undefined;
  const ssh = executable ? { executable, ask: !full } : undefined;

  return local || ssh ? { local, ssh } : undefined;
}

function localPolicy(state: HostState, spec: ThreadSpec, mode: PermissionMode): LocalPolicy | undefined {
  if (mode === PermissionMode.FULL_ACCESS) return { ask: false };

  const codex = spec.provider === Provider.CODEX;

  if (!codex && mode === PermissionMode.READ_ONLY) return;

  if (
    ![
      PermissionMode.UNSPECIFIED,
      PermissionMode.ASK,
      PermissionMode.READ_ONLY,
      PermissionMode.ACCEPT_EDITS,
      PermissionMode.FULL_AUTO,
    ].includes(mode)
  )
    return;

  const launcher = state.config?.codex;

  // Use only the worker's resolved CLI. Never look up a launcher on the workspace or agent's PATH.
  if (
    (process.platform !== "linux" && process.platform !== "darwin") ||
    !launcher?.enabled ||
    !launcher.executable ||
    !isAbsolute(launcher.executable) ||
    isWithin(spec.cwd, launcher.executable)
  )
    return;

  // Codex can run anything within its turn sandbox. Escalations still go through its native tool.
  // The other providers ask before shell execution, even when ordinary edits are pre-approved.
  return {
    ask: !codex && mode !== PermissionMode.FULL_AUTO,
    sandbox: {
      executable: launcher.executable,
      profile: codex && codexPermissions(mode).sandbox === "read-only" ? ":read-only" : ":workspace",
    },
  };
}

export interface PreparedSandbox {
  readonly root: string;
  readonly workspace: string;
  readonly launcherCwd: string;
  readonly prefix: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  cleanup(): Promise<void>;
}

export function prepareSandboxConfig(
  cwd: string,
  state: HostState,
  sandbox: NonNullable<LocalPolicy["sandbox"]>,
): PreparedSandbox {
  // The writable temporary directory and the read-only policy must both be private to this process.
  const workspace = realpathSync(cwd);
  const data = realpathSync(state.options.dataDir);
  const executable = realpathSync(sandbox.executable);

  const protectedPaths = new Set([
    realpathSync(state.secrets.root),
    join(homedir(), ".ssh"),
    ...[
      "journal.db",
      "journal.db-wal",
      "journal.db-shm",
      "homes",
      "codex-home",
      "claude-home",
      "grok-home",
      "antigravity-home",
    ].map((name) => join(data, name)),
  ]);

  if (state.options.configPath) {
    protectedPaths.add(state.options.configPath);
    protectedPaths.add(realpathSync(state.options.configPath));
  }

  if (
    isWithin(workspace, data) ||
    isWithin(workspace, executable) ||
    [...protectedPaths, data].some((path) => /[*?[\]{}\p{Cc}]/u.test(path))
  )
    throw new Error("The shell sandbox must be separate from the workspace.");

  const root = mkdtempSync(join(data, "shell-sandbox-"));

  try {
    const home = join(root, "home");
    const tmp = join(root, "tmp");
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(tmp, { mode: 0o700 });
    const name = "canopy_" + crypto.randomUUID().replaceAll("-", "");

    // Keep the worker's secret store and the policy private. Only this shell's temporary root is writable.
    const config = [
      `[permissions.${name}]`,
      `extends = "${sandbox.profile}"`,
      `[permissions.${name}.network]`,
      "enabled = false",
      `[permissions.${name}.filesystem]`,
      '":slash_tmp" = "read"',
      `${JSON.stringify(home)} = "deny"`,
      ...[...protectedPaths].map((path) => `${JSON.stringify(path)} = "deny"`),
    ];

    writeFileSync(join(home, "config.toml"), config.join("\n"), { flag: "wx", mode: 0o600 });

    return {
      root,
      workspace,
      launcherCwd: root,
      prefix: [sandbox.executable, "sandbox", "--include-managed-config", "-P", name, "-C", workspace, "--"],
      env: { CODEX_HOME: home, TMPDIR: tmp },
      cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 2 }),
    };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

export function launchThreadShell(cwd: string, state: HostState, { sandbox }: LocalPolicy) {
  if (!sandbox) return startThreadShell(cwd);
  const prepared = prepareSandboxConfig(cwd, state, sandbox);

  try {
    const shell = startThreadShell(prepared.workspace, {
      launcherCwd: prepared.launcherCwd,
      prefix: prepared.prefix,
      env: prepared.env,
    });

    return {
      ...shell,
      close: async () => {
        await shell.close();
        await prepared.cleanup();
      },
    };
  } catch (error) {
    rmSync(prepared.root, { recursive: true, force: true });
    throw error;
  }
}
