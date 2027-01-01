import { z } from "zod";
import { Match } from "effect";
import { AgentTool } from "@canopy/contracts";
import { ProcessTimeoutError, runProcess } from "@canopy/process-governor";
import { installEnv, redactLine } from "../cli-tools/installer.ts";
import { systemChrome } from "./browser-launch.ts";
import { toolArgv, toolEnvironment, type ToolEnv } from "./paths.ts";
import type { AgentToolSpec } from "./specs.ts";
import { agentToolScopeArgs, type AgentToolScope } from "./scope.ts";

export interface ToolReadiness {
  readonly ready: boolean;
  readonly detail: string;
  readonly browserExecutable?: string;
  readonly macPermissionPane?: "Privacy_Accessibility" | "Privacy_ScreenCapture";
  readonly needsDevice?: boolean;
}

const permission = z.object({ state: z.enum(["granted", "not_required", "denied", "unknown"]) });

const desktopStatus = z.object({
  ok: z.literal(true),
  data: z.object({
    platform: z.string(),
    supported_surfaces: z.array(z.string()).min(1),
    permissions: z.object({ accessibility: permission, screen_recording: permission }),
  }),
});

const browserDoctor = z.object({
  success: z.boolean(),
  checks: z.array(z.object({ id: z.string(), status: z.string(), message: z.string() })),
});

const deviceDoctor = z.object({
  success: z.literal(true),
  data: z.object({
    status: z.enum(["pass", "warn", "fail", "info"]),
    checks: z.array(
      z.object({
        id: z.string(),
        status: z.string(),
        summary: z.string(),
        evidence: z.json().optional(),
      }),
    ),
  }),
});

// A failed device check can also mean an inventory error. Only a completed, empty scan permits activation.
const emptyInventory = z.object({
  available: z.literal(0),
  booted: z.literal(0),
  failures: z.array(z.never()).optional(),
  code: z.never().optional(),
});

function desktopReady(stdout: string, platform: NodeJS.Platform, sourceEnv: ToolEnv): ToolReadiness {
  const status = desktopStatus.safeParse(JSON.parse(stdout));

  if (!status.success) return { ready: false, detail: "Desktop status did not confirm an accessibility session" };
  const { permissions } = status.data.data;

  const matches =
    status.data.data.platform ===
    Match.value(platform).pipe(
      Match.when("win32", () => "windows"),
      Match.when("darwin", () => "macos"),
      Match.orElse((value) => value),
    );

  const allowed = (state: string) => state === "granted" || state === "not_required";

  if (!matches) return { ready: false, detail: "Desktop status reported a different operating system" };

  const accessibility = allowed(permissions.accessibility.state);

  // Screen Recording is a macOS TCC permission. Linux and Windows may report
  // the field as unknown because those platforms do not have this permission.
  if (platform === "darwin") {
    const missing = [
      accessibility ? "" : "Accessibility",
      allowed(permissions.screen_recording.state) ? "" : "Screen Recording",
    ]
      .filter(Boolean)
      .join(" and ");

    if (missing) {
      const instructions = sourceEnv["CANOPY_DESKTOP_APP_PATH"]
        ? "If Canopy is missing, drag it from Finder into the list."
        : "Add the app that started the worker if it’s missing from the list.";

      return {
        ready: false,
        detail: `Allow ${missing} in System Settings on the Mac running this worker. ${instructions} Then select Check tools.`,
        macPermissionPane: accessibility ? "Privacy_ScreenCapture" : "Privacy_Accessibility",
      };
    }
  }

  if (!accessibility)
    return { ready: false, detail: "Grant Accessibility permission and run the worker in your graphical session" };

  return { ready: true, detail: "ready" };
}

function browserReady(stdout: string): ToolReadiness {
  const doctor = browserDoctor.safeParse(JSON.parse(stdout));

  if (!doctor.success) return { ready: false, detail: "Browser doctor returned an unsupported response" };
  const failure = doctor.data.checks.find((check) => check.status === "fail");

  const launched = doctor.data.checks.some(
    (check) => check.id === "launch.elapsed" && ["pass", "warn"].includes(check.status),
  );

  if (failure) return { ready: false, detail: failure.message };

  if (!doctor.data.success || !launched)
    return { ready: false, detail: "Browser runtime launch was not verified; run agent-browser doctor" };

  return { ready: true, detail: "ready" };
}

function deviceReady(stdout: string): ToolReadiness {
  const doctor = deviceDoctor.safeParse(JSON.parse(stdout));

  if (!doctor.success) return { ready: false, detail: "Device doctor returned an unsupported response" };
  const { checks, status } = doctor.data.data;
  const failures = checks.filter((check) => check.status === "fail");
  const failure = failures.find((check) => check.id !== "device") ?? failures[0];

  if (failure) {
    const needsDevice =
      status === "fail" &&
      failure.id === "device" &&
      emptyInventory.safeParse(failure.evidence).success &&
      checks.every(
        (check) => check === failure || (check.id !== "device" && ["pass", "warn", "info"].includes(check.status)),
      );

    return { ready: false, detail: failure.summary, needsDevice };
  }

  const device = checks.some((check) => check.id === "device" && check.status === "pass");

  if (status === "fail" || !device)
    return { ready: false, detail: "No usable device was confirmed; run agent-device doctor" };

  return { ready: true, detail: "ready" };
}

/** Readiness uses the CLI's own runtime checks, never an install marker or a version string alone. */
export async function preflightAgentTool(
  spec: AgentToolSpec,
  path: string,
  sourceEnv: ToolEnv,
  platform: NodeJS.Platform,
  scope: AgentToolScope = {},
  signal?: AbortSignal,
): Promise<ToolReadiness> {
  const chrome = spec.tool === AgentTool.BROWSER && systemChrome(sourceEnv, platform);

  if (chrome) {
    const preferred = await checkRuntime(
      spec,
      path,
      { ...sourceEnv, AGENT_BROWSER_EXECUTABLE_PATH: chrome },
      platform,
      scope,
      signal,
    );

    if (preferred.ready) return { ...preferred, browserExecutable: chrome };

    if (signal?.aborted) return preferred;
  }

  return checkRuntime(spec, path, sourceEnv, platform, scope, signal);
}

async function checkRuntime(
  spec: AgentToolSpec,
  path: string,
  sourceEnv: ToolEnv,
  platform: NodeJS.Platform,
  scope: AgentToolScope,
  signal?: AbortSignal,
): Promise<ToolReadiness> {
  const args =
    spec.tool === AgentTool.DESKTOP
      ? desktopStatusArgs(scope, platform)
      : spec.tool === AgentTool.BROWSER
        ? ["doctor", "--offline", "--json"]
        : ["doctor", "--json", ...agentToolScopeArgs(spec.tool, scope)];

  const { secrets } = installEnv(sourceEnv);
  const env = toolEnvironment(sourceEnv, platform);

  try {
    const input = {
      argv: toolArgv(path, args, env, platform),
      env,
      timeoutMs: 12_000,
      maxBytes: 256 * 1024,
      ...(signal && { signal }),
    };

    const result = await runProcess(input, { kind: "probe", maxQueueMs: 2_500, ...(signal && { signal }) });

    const readiness =
      spec.tool === AgentTool.DESKTOP
        ? desktopReady(result.stdout, platform, sourceEnv)
        : spec.tool === AgentTool.BROWSER
          ? browserReady(result.stdout)
          : deviceReady(result.stdout);

    return {
      ready: result.code === 0 && readiness.ready,
      detail:
        result.code !== 0 && readiness.ready ? `${spec.label} preflight failed` : redactLine(readiness.detail, secrets),
      ...(result.code === 0 && readiness.macPermissionPane && { macPermissionPane: readiness.macPermissionPane }),
      ...((result.code === 0 || result.code === 1) && readiness.needsDevice && { needsDevice: true }),
    };
  } catch (error) {
    return {
      ready: false,
      detail:
        error instanceof ProcessTimeoutError
          ? "Runtime check exceeded its time or output limit"
          : "Runtime check did not return a valid response",
    };
  }
}

function desktopStatusArgs(scope: AgentToolScope, platform: NodeJS.Platform): string[] {
  // Windows can deny access to the CLI's default session while the worker's named sessions are healthy.
  if (platform !== "win32") return ["status"];

  return [...agentToolScopeArgs(AgentTool.DESKTOP, { session: scope.session || "canopy-readiness" }), "status"];
}
