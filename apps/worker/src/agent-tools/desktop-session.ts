import { setTimeout as delay } from "node:timers/promises";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AutomationCall } from "../agent-tools-mcp/session-policy.ts";
import type { MacSessionReader, MacSessionState } from "./mac-session.ts";

const limit = 30_000;
const options = z.strictObject({ wait_ms: z.int().min(0).max(limit).default(0) });

export const desktopSessionState: Tool = {
  name: "desktop_session_state",
  description:
    "Check the Mac session. Set wait_ms only when the next step requires the owner to unlock. This never unlocks the Mac or repeats an action. Take a fresh snapshot before continuing.",
  inputSchema: {
    type: "object",
    properties: { wait_ms: { type: "integer", minimum: 0, maximum: limit, default: 0 } },
    additionalProperties: false,
  },
};

export const lockedDesktopRecovery =
  "Use desktop_session_state with wait_ms=30000 only if the lock blocks the required window, tab or action. " +
  "After unlock, list windows again and verify the target and last outcome. If enabled, use the separate Agent Browser session only for authorized independent web steps.";

const messages = {
  locked:
    "The Mac is locked. With Allow use while locked and macOS Accessibility, call desktop_list_windows with only the exact app name, " +
    "then desktop_snapshot with only that name and the native window_id. In the verified accessible window or tab, use desktop_background " +
    "for one click or set_value per fresh qualified ref_id. Stop on denial. Physical input and screen capture require unlock. " +
    lockedDesktopRecovery,
  off_console: "The worker has no active Mac desktop. Ask the owner to return to this Mac session.",
  on_console: "The Mac reports an active session. Take a fresh snapshot to verify the target window.",
  unknown: "Canopy could not read the Mac session. Ask the owner to check the Mac.",
};

function stateResult(state: MacSessionState, refused: boolean): CallToolResult {
  const message = messages[state];

  return {
    isError: refused,
    content: [{ type: "text", text: message }],
    structuredContent: refused
      ? {
          ok: false,
          error: { code: "SESSION_UNAVAILABLE", kind: state, message, disposition: { delivery: "not_delivered" } },
        }
      : { ok: true, data: { state } },
  };
}

export function desktopRefusal(name: string, read: MacSessionReader): CallToolResult | undefined {
  if (name === "desktop_session_end" || name === "desktop_cursor_overlay_disable") return;
  const state = read();

  return state === "locked" || state === "off_console" ? stateResult(state, true) : undefined;
}

export async function observeDesktopSession(
  params: AutomationCall,
  read: MacSessionReader,
  signal: AbortSignal,
  assertOpen: () => void,
): Promise<CallToolResult> {
  const args = options.safeParse(params.arguments);

  if (!args.success)
    return { isError: true, content: [{ type: "text", text: "Use only wait_ms, an integer from 0 to 30000." }] };

  const deadline = performance.now() + args.data.wait_ms;

  while (true) {
    signal.throwIfAborted();
    assertOpen();
    const state = read();
    const remaining = deadline - performance.now();

    if (state !== "locked" || remaining <= 0) return stateResult(state, false);
    await delay(Math.min(500, remaining), undefined, { signal });
  }
}
