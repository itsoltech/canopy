import type { BrowserHandoffs } from "./browser-handoff.ts";
import type { BrowserSessionDefaults } from "@canopy/contracts";
import { browserDefaultsInitializer, browserLaunchSettler } from "./browser-defaults.ts";
import { configureBrowser, type BrowserLaunch } from "./browser-launch.ts";
import { loginAccess } from "./browser-login-sessions.ts";
import { BrowserMcp } from "./browser-mcp.ts";
import type { ToolEnv } from "./paths.ts";
import type { AgentToolsOptions } from "./reports.ts";
import { agentToolSession } from "./scope.ts";

export function browserServer(
  options: AgentToolsOptions,
  handoffs: BrowserHandoffs,
  path: string,
  env: ToolEnv,
  threadId: string,
  launch: BrowserLaunch,
  defaults: BrowserSessionDefaults | undefined,
  allowSecrets: boolean,
  browserOnly: boolean,
) {
  const session = agentToolSession(threadId);
  const readSecret = options.readManualSecret;
  const browserEnv = { ...env };
  configureBrowser(browserEnv, launch);

  return {
    browserLaunch: launch,
    env: { AGENT_BROWSER_SESSION: session },
    prepare: browserDefaultsInitializer(path, browserEnv, session, defaults, launch),
    configure: (nativeEnv: ToolEnv) => ({
      prepare: browserDefaultsInitializer(path, nativeEnv, session, defaults, launch),
      managed: new BrowserMcp(
        path,
        nativeEnv,
        session,
        handoffs,
        readSecret && ((id) => readSecret(threadId, id)),
        loginAccess(options.projectLogins, threadId),
        allowSecrets,
        browserOnly,
        browserLaunchSettler(path, nativeEnv, session, launch),
      ),
    }),
  };
}
