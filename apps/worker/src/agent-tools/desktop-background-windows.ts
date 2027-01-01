import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { backgroundWindowId } from "../agent-tools-mcp/desktop-background.ts";
import { lockedDesktopRecovery } from "./desktop-session.ts";
import { desktopWindows, nativeData, type WindowIdentity } from "./desktop-window.ts";

const windowList = z
  .array(
    desktopWindows.element.extend({
      id: backgroundWindowId,
      accessible: z.boolean(),
    }),
  )
  .max(2048);

const failure = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string(), details: z.object({ kind: z.string().optional() }).nullish() }),
});

// Never forward native messages or details. They can contain titles or information about another app.
export function backgroundFailure(result: CallToolResult | undefined, locked: boolean): CallToolResult | undefined {
  const error = failure.safeParse(result?.structuredContent).data?.error;

  if (!error) return;

  if (error.code === "PERM_DENIED" || error.code === "POLICY_DENIED")
    return unavailable("access_denied", "Agent Desktop denied access. Stop and tell the owner.");

  if (error.details?.kind === "no_console_session")
    return unavailable(
      "off_console",
      "Agent Desktop has no active Mac session. Ask the owner to return to this session.",
    );

  if (locked && error.details?.kind === "screen_locked")
    return unavailable(
      "screen_locked",
      "Agent Desktop could not read the app while the Mac was locked. " + lockedDesktopRecovery,
    );

  if (error.code === "APP_NOT_FOUND" || error.code === "WINDOW_NOT_FOUND")
    return unavailable("target_changed", "The app or window is no longer available. Get a fresh window list.");

  if (error.code === "TIMEOUT" || error.code === "APP_UNRESPONSIVE")
    return unavailable(
      "app_unresponsive",
      "The app did not respond in time. Wait before requesting a fresh window list.",
    );

  return unavailable("native_error", "Agent Desktop could not read the app. Check Agent Desktop on the Mac.");
}

/** Only for reads and pre-dispatch failures. A native input failure might follow delivery. */
function unavailable(kind: string, message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: {
      ok: false,
      error: { code: "BACKGROUND_UNAVAILABLE", kind, message, disposition: { delivery: "not_delivered" } },
    },
  };
}

export function backgroundWindows(
  result: CallToolResult | undefined,
  owner: Omit<WindowIdentity, "id"> & { name: string },
  locked: boolean,
) {
  const windows = windowList.safeParse(nativeData(result, "list-windows")).data;

  if (!windows)
    return {
      refusal:
        backgroundFailure(result, locked) ??
        unavailable(
          "invalid_window_list",
          "Agent Desktop returned an invalid window list. Check the installed version.",
        ),
    };

  if (!windows.length)
    return {
      refusal: unavailable(
        "empty_window_list",
        "Agent Desktop listed no windows for this app. " +
          (locked ? lockedDesktopRecovery : "Check that the app has an open window."),
      ),
    };

  const owned = windows.filter(
    (win) => win.app_name === owner.name && win.pid === owner.pid && win.process_instance === owner.process_instance,
  );

  if (!owned.length)
    return {
      refusal: unavailable(
        "window_owner_mismatch",
        "Canopy could not verify the window owner. Get a fresh window list.",
      ),
    };

  const accessible = owned.filter((win) => win.accessible);

  if (accessible.length) return { windows: accessible };

  if (locked)
    return {
      refusal: unavailable(
        "locked_window_unavailable",
        "The app is open, but macOS Accessibility cannot identify its window while the Mac is locked. " +
          lockedDesktopRecovery,
      ),
    };

  return {
    refusal: unavailable(
      "no_accessible_windows",
      "Agent Desktop found no accessible windows for this app. Check the app’s Accessibility support.",
    ),
  };
}
