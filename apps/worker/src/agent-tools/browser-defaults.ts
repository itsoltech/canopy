import { browserFlags, configureBrowser, type BrowserLaunch, type LaunchSample } from "./browser-launch.ts";
import type { BrowserSessionDefaults } from "@canopy/contracts";
import { runProcess } from "@canopy/process-governor";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { browserText } from "./browser-dialogs.ts";
import { toolArgv, toolEnvironment, type ToolEnv } from "./paths.ts";
import { serializeAgentTool } from "./queue.ts";

const runtime = z.object({ data: z.object({ runtime: z.object({ browserLaunched: z.boolean() }).nullable() }) });
const result = z.object({ success: z.boolean(), data: z.json().optional() });

const passiveTools = new Set([
  "agent_browser_doctor",
  "agent_browser_close",
  "agent_browser_session_list",
  "agent_browser_session_info",
]);

async function sessionCommand(executable: string, env: ToolEnv, session: string, args: string[], signal: AbortSignal) {
  const output = await runProcess(
    {
      argv: toolArgv(executable, ["--json", "--session", session, ...args], env),
      env,
      signal,
      timeoutMs: 60_000,
      maxBytes: 512 * 1024,
    },
    { kind: "utility", maxQueueMs: 2_500, signal },
  );

  const parsed = result.parse(JSON.parse(output.stdout));

  if (output.code !== 0 || !parsed.success) throw new Error("Browser session defaults could not be initialized");

  return parsed;
}

// agent-browser reports runtimeError: null on success. Any reported error leaves the session unreadable.
const nativeRuntime = z.object({
  data: z.object({
    runtime: z.object({ browserLaunched: z.boolean() }).nullable(),
    runtimeError: z.null().optional(),
  }),
});

const UNREADABLE =
  "Canopy could not check this thread's browser while the Mac is locked. Unlock the Mac, or close the browser session, and try again.";

/** The native session could not be read on a locked Mac, so no launch mode is safe. */
class UnreadableBrowser extends Error {}

/** Whether the native session still runs Chrome, asked without launch flags that could relaunch it. */
async function browserRunning(executable: string, env: ToolEnv, session: string, signal: AbortSignal) {
  const plain = { ...env };
  Reflect.deleteProperty(plain, "AGENT_BROWSER_HEADED");

  try {
    const { data } = nativeRuntime.parse(await sessionCommand(executable, plain, session, ["session", "info"], signal));

    return data.runtime?.browserLaunched === true;
  } catch {
    signal.throwIfAborted();

    // Neither guess is safe: headless could relaunch the owner's window, a window cannot open on the lock screen.
    throw new UnreadableBrowser(UNREADABLE);
  }
}

/**
 * Choose the launch from one lock sample, then pin or apply it. A locked Mac starts a new session's Chrome
 * headless even when the owner asked for its window. A browser that still runs keeps its launch: changing it
 * would discard the owner's tabs.
 */
export async function settleLockedLaunch(
  executable: string,
  env: ToolEnv,
  session: string,
  launch: BrowserLaunch,
  signal: AbortSignal,
  pin = false,
): Promise<void> {
  const finish = (sample: LaunchSample | undefined, running: boolean) => {
    launch.choose(sample, running);

    if (pin) launch.activate();
    else launch.refresh();
  };

  // Nothing to check: choose and pin synchronously, so no later lock sample can change the choice.
  if (!launch.sample()) {
    finish(undefined, false);

    return;
  }

  await serializeAgentTool(`browser-defaults:${session}`, async () => {
    const sample = launch.sample();
    finish(sample, sample ? await browserRunning(executable, env, session, signal) : false);
  });
}

/** Preview and one-shot commands resolve the launch before use. Only an active operation pins it. */
export async function settleBrowserOperation(executable: string, env: ToolEnv, session: string, launch: BrowserLaunch) {
  const nativeEnv = toolEnvironment(env);
  configureBrowser(nativeEnv, launch);
  await settleLockedLaunch(executable, nativeEnv, session, launch, AbortSignal.timeout(10_000));

  return nativeEnv;
}

/**
 * Runs for an authorized active call before any session command, including managed reads such as the
 * Chrome address. Their launch flags then match the mode this call will use, without pinning it yet.
 */
export function browserLaunchSettler(
  executable: string,
  env: ToolEnv,
  session: string,
  launch: BrowserLaunch,
): (tool: string, signal: AbortSignal) => Promise<CallToolResult | undefined> {
  return async (tool, signal) => {
    if (passiveTools.has(tool)) return;

    try {
      await settleLockedLaunch(executable, env, session, launch, signal);

      return undefined;
    } catch (error) {
      // Tell the agent what the owner can do; a generic failure would invite retries.
      if (error instanceof UnreadableBrowser) return browserText(UNREADABLE, true);
      throw error;
    }
  };
}

/** Only authorized active calls reach this hook; native state survives bridge and worker restarts. */
export function browserDefaultsInitializer(
  executable: string,
  env: ToolEnv,
  session: string,
  defaults: BrowserSessionDefaults | undefined,
  launch: BrowserLaunch,
): (tool: string, signal: AbortSignal) => Promise<void> {
  return async (tool, signal) => {
    if (passiveTools.has(tool)) return;
    signal.throwIfAborted();
    await settleLockedLaunch(executable, env, session, launch, signal, true);

    if (
      !defaults ||
      (!defaults.colorScheme && defaults.viewportWidth === undefined && defaults.viewportHeight === undefined)
    )
      return;

    await serializeAgentTool(`browser-defaults:${session}`, async () => {
      signal.throwIfAborted();

      // Activation pinned the mode and updated this environment, so these flags match the session.
      const command = (args: string[]) =>
        sessionCommand(executable, env, session, [...browserFlags(env), ...args], signal);

      const info = runtime.parse(await command(["session", "info"]));

      if (info.data.runtime?.browserLaunched) return;
      const color = defaults.colorScheme ? ["--color-scheme", defaults.colorScheme] : [];
      const dimensions = defaults.viewportWidth !== undefined && defaults.viewportHeight !== undefined;

      // The viewport command launches the browser with the selected media before the requested navigation.
      await command([
        ...color,
        ...(dimensions
          ? ["set", "viewport", String(defaults.viewportWidth), String(defaults.viewportHeight)]
          : ["open", "about:blank"]),
      ]);
    });
  };
}
