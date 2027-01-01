import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AutomationCall } from "../agent-tools-mcp/session-policy.ts";
import type { LocalAutomationServer } from "../agent-tools-mcp/stdio.ts";
import { browserText } from "./browser-dialogs.ts";
import { BROWSER_UNCONFIRMED, type BrowserHandoffs } from "./browser-handoff.ts";

type Dispatch = Parameters<NonNullable<LocalAutomationServer["managed"]>["call"]>[2];

// The project login action reports navigation status. Page content comes from separate browser tools.
export function projectLoginNavigation(next: Dispatch): Dispatch {
  return async (call, signal) => {
    const result = await next(call, signal).catch(() => undefined);

    signal.throwIfAborted();

    return result && !result.isError
      ? browserText("Opened the page.")
      : browserText("Couldn’t open the page. Check the URL and try again.", true);
  };
}

const submissions = new Set(["agent_browser_click", "agent_browser_press"]);

const rejected = z.object({
  exitCode: z.literal(1),
  response: z.object({ success: z.literal(false), data: z.null(), error: z.string() }),
});

// Only the pinned CLI's exact target lookup failures prove a click could not have been delivered.
function acknowledged(call: AutomationCall, result: CallToolResult) {
  if (!result.isError) return true;

  if (call.name !== "agent_browser_click") return false;
  const selector = z.string().safeParse(call.arguments["selector"]).data;
  const reason = rejected.safeParse(result.structuredContent).data?.response.error;

  if (!selector || !reason) return false;

  return (
    (/^@e\d+$/.test(selector) && reason === "Unknown ref: " + selector.slice(1)) ||
    reason ===
      "Element not found: " +
        selector +
        ". Verify the selector, role, or name is correct and the element exists in the DOM."
  );
}

const observations = new Set([
  "agent_browser_snapshot",
  "agent_browser_get_title",
  "agent_browser_get_url",
  "agent_browser_get_text",
  "agent_browser_dialog_status",
]);

export function browserRestarted(handoffs: BrowserHandoffs, session: string, vault: boolean) {
  if (vault && handoffs.recoverable(session))
    return browserText(
      "Worker restarted. Use agent_browser_vault_restore once with the original login and HTTPS URL. Never replay a previous action.",
      true,
    );

  return browserText(
    handoffs.hasSavedMasks(session)
      ? "The worker restarted. Ask the owner to review the page in Browser Preview and return control before taking a fresh snapshot. If the browser is gone, the owner can choose Reset browser. Never repeat an unconfirmed action."
      : "The worker lost the private text filters. Returning control cannot restore them. Ask the owner to save their work and choose Reset browser in Browser Preview. This closes the old tabs. Never repeat an unconfirmed action.",
    true,
  );
}

export function browserBlocked(handoffs: BrowserHandoffs, session: string, tool: string, live?: () => boolean) {
  if (live && !live()) return browserText("The browser authorization ended. Check the current turn.", true);

  if (!observations.has(tool) && handoffs.unconfirmed(session)) return browserText(BROWSER_UNCONFIRMED, true);

  return undefined;
}

/**
 * Unlike a task with a known record ID and expected final value, a generic click has no reliable
 * postcondition. Fence an unanswered native dispatch until review, even across a worker restart.
 * An MCP reply acknowledges transport only. The agent still has to inspect the outcome.
 */
export function browserDispatch(
  handoffs: BrowserHandoffs,
  session: string,
  next: Dispatch,
  live?: () => boolean,
): Dispatch {
  return async (call, signal, active) => {
    let acknowledge: (() => void) | undefined;

    const admitted = () => {
      if (signal.aborted || (live && !live()) || (active && !active()) || handoffs.paused(session)) return false;

      // Stdio calls this hook after tool lookup and defaults, immediately before sending.
      if (submissions.has(call.name)) acknowledge ??= handoffs.reserveInput(session);

      return true;
    };

    try {
      const result = await next(call, signal, admitted);

      if (!acknowledge) return result;

      if (result && acknowledged(call, result) && !signal.aborted && (!live || live())) {
        acknowledge();

        return result;
      }
    } catch (error) {
      if (!acknowledge) throw error;
    }

    return browserText(BROWSER_UNCONFIRMED, true);
  };
}
