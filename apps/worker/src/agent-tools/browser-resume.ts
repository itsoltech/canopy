import { browserAutomation } from "@canopy/domain";
import { z } from "zod";
import type { AutomationCall, AutomationContext } from "../agent-tools-mcp/session-policy.ts";
import { browserText } from "./browser-dialogs.ts";
import { browserRestarted } from "./browser-dispatch.ts";
import type { BrowserHandoffs } from "./browser-handoff.ts";
import { sessionMarked } from "./browser-logins.ts";
import { isPrivateSnapshot, privateBrowserCall } from "./browser-private-view.ts";
import type { BrowserCommand } from "./browser-session.ts";
import { ephemeralBrowser } from "./browser-vault.ts";
import type { ToolEnv } from "./paths.ts";

const stopped = z.object({
  success: z.literal(true),
  data: z.discriminatedUnion("active", [
    z.object({ session: z.string(), active: z.literal(false), runtimeError: z.null(), runtime: z.null() }),
    // Preview may already have started a daemon with no browser.
    z.object({
      session: z.string(),
      active: z.literal(true),
      runtimeError: z.null(),
      runtime: z.object({
        session: z.string(),
        engine: z.literal("chrome"),
        browserLaunched: z.literal(false),
        pageCount: z.literal(0),
        restoreStatus: z.literal("not_configured"),
        compatibilityStatus: z.literal("current"),
      }),
    }),
  ]),
});

const sessions = z.object({ success: z.literal(true), data: z.object({ sessions: z.array(z.string()) }) });

async function gone(command: BrowserCommand, session: string, signal: AbortSignal) {
  // A CDP connection failure is not proof of closure. Both checks are passive.
  const info = stopped.safeParse(await command(["session", "info"], signal));

  if (!info.success || info.data.data.session !== session) return false;
  const state = info.data.data;

  if (state.active && state.runtime.session !== session) return false;
  const list = sessions.parse(await command(["session", "list"], signal));

  return list.data.sessions.includes(session) === state.active;
}

// Runs inside the same queue as owner handbacks, ordinary calls, vault recovery and cleanup.
// Only an authorized open on a confirmed absent ephemeral session can fall through to native MCP.
export async function resumeBrowser(
  handoffs: BrowserHandoffs,
  session: string,
  command: BrowserCommand,
  env: ToolEnv,
  vault: boolean,
  call: AutomationCall,
  signal: AbortSignal,
  context?: AutomationContext,
) {
  const live = () => !signal.aborted && !!context?.browserLive?.() && !handoffs.paused(session);
  const review = () => browserRestarted(handoffs, session, vault);

  if (!live() || handoffs.unconfirmed(session) || sessionMarked(session) || handoffs.recoverable(session))
    return review();
  const snapshot = isPrivateSnapshot(call);

  if (!vault && ephemeralBrowser(env) && (await gone(command, session, signal).catch(() => false))) {
    if (
      call.name === "agent_browser_open" &&
      browserAutomation(session, call.name, call.arguments) &&
      live() &&
      handoffs.resume(session)
    )
      return undefined;

    return browserText(
      "The previous browser closed. Use agent_browser_open to open the requested page in a fresh session. Never repeat an unconfirmed action.",
      true,
    );
  }

  if (!snapshot && handoffs.hasSavedMasks(session))
    return browserText(
      "The worker restarted. Take a fresh agent_browser_snapshot without selectors to resume. Never replay a previous action.",
      true,
    );

  const key = context?.browserMaskKey;

  if (!snapshot || !key || !live()) return review();
  const input = handoffs.restartCandidate(session, key);

  if (!input?.document) return review();
  // The restricted snapshot checks every frame, the exact document and the private fields twice.
  const view = await privateBrowserCall(command, input, call, signal, live);

  if (view.isError || !live() || !handoffs.resume(session, { input, key })) {
    input.close();

    return review();
  }

  return view;
}
