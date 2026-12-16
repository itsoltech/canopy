import { browserInstructions } from "./browser-only.ts";
import { PermissionMode, type ThreadSpec } from "@canopy/contracts";
import { realpathSync } from "node:fs";
import { checkCodexPlugins, codexThreadProvider } from "./launch.ts";
import { codexPermissions } from "./permissions.ts";
import type { CodexThreadContext } from "./thread-types.ts";
import { threadInstructions } from "../thread-instructions.ts";
import type { CodexSandboxProfile } from "./sandbox-profile.ts";

export function codexThreadCwd(cwd: string): string {
  // On Windows Codex compares legacy and canonical writable roots. Pass the same path to both,
  // including when Windows returned an 8.3 short name for the workspace.
  return process.platform === "win32" ? realpathSync.native(cwd) : cwd;
}

/** Shared placement and permission parameters for start, resume and prefix replacement. */
export function threadParams(ctx: CodexThreadContext, spec: ThreadSpec, sandboxProfile?: CodexSandboxProfile) {
  const home = ctx.options.launch.cliHomes ?? ctx.options.launch.env["CODEX_HOME"];

  if (home) checkCodexPlugins(home);
  const profile = ctx.options.profile(spec.providerProfileId);

  if (!profile) throw new Error(`provider profile "${spec.providerProfileId || "native"}" is not available`);

  const browser = ctx.options.browser;
  const cwd = browser?.cwd ?? sandboxProfile?.cwd ?? codexThreadCwd(spec.cwd);

  return {
    cwd,
    ...(spec.enableWorktreeSwitch && { runtimeWorkspaceRoots: [cwd] }),
    serviceTier: spec.serviceTier || "default",
    // Scratch sessions must not discover instructions above their isolated directory.
    config: {
      ...((spec.scratch || browser) && { project_root_markers: [] }),
      ...(browser && { project_doc_max_bytes: 0 }),
      ...ctx.connectorMcp?.config(spec),
      ...sandboxProfile?.config,
    },
    ...(spec.model && { model: spec.model }),
    ...(browser && { baseInstructions: "You are a browser assistant in Canopy. Work only on the delegated task." }),
    developerInstructions: browser ? browserInstructions : threadInstructions(spec.instructions),
    ...(sandboxProfile
      ? { approvalPolicy: "never" as const, permissions: sandboxProfile.id }
      : codexPermissions(browser ? PermissionMode.READ_ONLY : spec.permissionMode)),
    ...codexThreadProvider(profile),
  };
}
