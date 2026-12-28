import { PermissionMode, Provider } from "@canopy/contracts";

/** CLIs with known skill installation directories on the worker. */
export const SKILL_HARNESSES = ["claude", "codex", "grok", "antigravity"] as const;
export const HARNESSES = [...SKILL_HARNESSES, "acp"] as const;

export type Harness = (typeof HARNESSES)[number];

const providers: Record<Harness, Provider> = {
  claude: Provider.CLAUDE,
  codex: Provider.CODEX,
  grok: Provider.GROK,
  antigravity: Provider.ANTIGRAVITY,
  acp: Provider.ACP,
};

export const HARNESS_NAMES: Record<Harness, string> = {
  claude: "Claude",
  codex: "Codex",
  grok: "Grok",
  antigravity: "Antigravity",
  acp: "ACP agent",
};

const byProvider = new Map(HARNESSES.map((harness) => [providers[harness], harness]));

export const isHarness = (name: string): name is Harness => Object.hasOwn(providers, name);

export const isSkillHarness = (name: string): name is (typeof SKILL_HARNESSES)[number] =>
  SKILL_HARNESSES.some((harness) => harness === name);

export const harnessOf = (provider: Provider): Harness | undefined => byProvider.get(provider);

export const providerOf = (name: string | null | undefined): Provider =>
  name && isHarness(name) ? providers[name] : Provider.UNSPECIFIED;

export function harnessName(provider: Provider): string {
  const harness = harnessOf(provider);

  return harness ? HARNESS_NAMES[harness] : "Unknown provider";
}

/** Providers with a tool-isolated runtime for bot turns and background text generation. */
export const supportsAdvisor = (provider: Provider): boolean =>
  provider === Provider.CLAUDE || provider === Provider.CODEX || provider === Provider.GROK;

export const supportsIsolatedRuns = (provider: Provider): boolean =>
  provider === Provider.CLAUDE || provider === Provider.CODEX || provider === Provider.GROK;

export const ANTIGRAVITY_PERMISSION_GUIDANCE = "Choose Ask, Read only, Accept edits, or Full access for Antigravity.";

const antigravityPermissions = new Set([
  PermissionMode.UNSPECIFIED,
  PermissionMode.ASK,
  PermissionMode.READ_ONLY,
  PermissionMode.ACCEPT_EDITS,
  PermissionMode.FULL_ACCESS,
]);

export function supportsThreadPermission(provider: Provider, mode: PermissionMode, os?: string): boolean {
  if (provider === Provider.CLAUDE && mode === PermissionMode.FULL_AUTO && os === "win32") return false;

  if (provider === Provider.ACP)
    return mode === PermissionMode.UNSPECIFIED || mode === PermissionMode.ASK || mode === PermissionMode.FULL_ACCESS;

  return provider !== Provider.ANTIGRAVITY || antigravityPermissions.has(mode);
}

export function permissionGuidance(provider: Provider): string {
  return provider === Provider.ACP ? "Choose Ask or Full access for an ACP agent." : ANTIGRAVITY_PERMISSION_GUIDANCE;
}

export const supportsNativeGoals = (provider: Provider): boolean =>
  provider === Provider.CLAUDE || provider === Provider.CODEX;

export const supportsSessionFork = (provider: Provider): boolean =>
  provider === Provider.CLAUDE || provider === Provider.CODEX;

/**
 * Whether a thread on this provider can steer messages into a running turn.
 * Claude and Codex always steer. Antigravity and ACP agents require `acp_steer_v1` on the worker;
 * Grok and configured ACP agents also require positive steering evidence from the probed profile catalog.
 */
export function profileSteerSupport(
  catalog:
    | {
        readonly profiles: readonly {
          readonly provider: Provider;
          readonly profileId: string;
          readonly detail?: string;
          readonly supportsSteer?: boolean;
        }[];
      }
    | undefined,
  provider: Provider,
  profileId?: string,
): boolean | undefined {
  const id = profileId && profileId !== "native" ? profileId : "native";
  const listed = catalog?.profiles.find((p) => p.provider === provider && (p.profileId || "native") === id);

  return listed && !listed.detail ? listed.supportsSteer : undefined;
}

export function supportsThreadSteer(options: {
  provider: Provider;
  workerSupportsAcpSteer?: boolean;
  profileSupportsSteer?: boolean | undefined;
}): boolean {
  if (options.provider === Provider.CLAUDE || options.provider === Provider.CODEX) return true;

  if (!options.workerSupportsAcpSteer) return false;

  if (options.provider === Provider.ANTIGRAVITY) return options.profileSupportsSteer !== false;

  if (options.provider === Provider.ACP || options.provider === Provider.GROK)
    return options.profileSupportsSteer === true;

  return false;
}

export function sessionForkProblem(harness: string): string | undefined {
  const provider = providerOf(harness);

  return supportsSessionFork(provider) ? undefined : `${harnessName(provider)} does not support session forks.`;
}
