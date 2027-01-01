import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { backgroundArgs, type BackgroundGrant, type BackgroundRequest } from "../agent-tools-mcp/desktop-background.ts";
import type { AutomationCall } from "../agent-tools-mcp/session-policy.ts";
import type { ToolEnv } from "./paths.ts";
import type { MacSessionMonitor, MacSessionState } from "./mac-session.ts";
import { backgroundFailure, backgroundWindows } from "./desktop-background-windows.ts";
import {
  desktopWindowIdentity,
  nativeData,
  qualifiedDesktopRef,
  readDesktopRef,
  sameDesktopWindow,
  type DesktopNativeCall,
  type WindowIdentity,
} from "./desktop-window.ts";

const application = z.object({
  name: z.string(),
  presentation: z.literal("foreground"),
  bundle_id: z.string().min(1),
  pid: desktopWindowIdentity.shape.pid,
  process_instance: desktopWindowIdentity.shape.process_instance,
});

const inventory = z.object({
  apps: z.array(z.looseObject({ name: z.string().min(1) })),
  complete: z.boolean().optional(),
  skipped: z.array(z.unknown()).optional(),
});

const snapshot = z.object({
  app: z.string(),
  window: z.object({ id: z.string() }),
  snapshot_id: z.string().regex(/^[a-zA-Z0-9_-]{3,64}$/),
  identity_unproven: z.literal(false).optional(),
  tree: z.object({}),
});

const excluded = new Set([
  "com.apple.loginwindow",
  "com.apple.securityagent",
  "com.apple.systempreferences",
  "com.apple.terminal",
  "com.apple.keychainaccess",
  "com.apple.passwords",
  "app.canopy.desktop",
  "com.apple.scripteditor2",
]);

function refused(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

const changed = () => refused("The session or window changed. List windows again and take a fresh snapshot.");

function backgroundOwner(result: CallToolResult | undefined, app: string) {
  const data = inventory.safeParse(nativeData(result, "list-apps")).data;

  if (!data) return { error: "Agent Desktop could not list running apps. Check Agent Desktop on the Mac." };

  if (data.complete === false || data.skipped?.length)
    return { error: "The list of running apps is incomplete. Ask the owner to check the Mac." };

  // list-apps also returns substring and alias matches. Count names before checking process metadata.
  const matches = data.apps.filter((candidate) => candidate.name === app);

  if (!matches.length) return { error: "No running app has that exact name. Check the app's display name." };

  if (matches.length > 1) return { error: "Multiple apps have that name. Ask the owner to close the other copies." };
  const owner = application.safeParse(matches[0]).data;

  if (!owner) return { error: "Canopy could not verify the running app. Ask the owner to check the app." };

  if (excluded.has(owner.bundle_id.toLowerCase()))
    return { error: "Canopy does not support background access to this app. Ask the owner to complete the task." };

  return { owner };
}

export type DesktopReadGrant = BackgroundGrant & { interactiveOnly?: boolean };

interface Observation {
  live: () => boolean;
  app: string;
  bundle: string;
  window: WindowIdentity;
  snapshot: string;
  state: MacSessionState;
  revision: number;
}

/** A ref action requires its own gateway decision and consumes one fresh snapshot. */
export class BackgroundDesktop {
  #last: Observation | undefined;
  #busy = false;

  constructor(
    private readonly session: string,
    private readonly env: ToolEnv,
    private readonly monitor: MacSessionMonitor,
  ) {}

  #proof(previous: Observation | undefined, state: MacSessionState, app: string, windowId: string, ref: string) {
    if (
      !previous?.live() ||
      previous.app !== app ||
      previous.state !== state ||
      previous.revision !== this.monitor.revision ||
      previous.window.id !== windowId ||
      qualifiedDesktopRef.exec(ref)?.[1] !== previous.snapshot
    )
      return;
    const proof = readDesktopRef(this.session, this.env, ref);

    if (
      proof?.app !== app ||
      proof.id !== windowId ||
      proof.pid !== previous.window.pid ||
      proof.process_instance !== previous.window.process_instance
    )
      return;

    return proof;
  }

  /** Sample this worker's session before asking for access. Never forward field contents or AX labels. */
  request(params: AutomationCall): BackgroundRequest {
    const input = backgroundArgs.parse(params.arguments);
    const { action, app } = input;
    const state = this.monitor.read();

    if (this.#last && this.#last.revision !== this.monitor.revision) this.#last = undefined;

    if (state !== "locked" && state !== "on_console")
      return { refusal: refused("The Mac session is unavailable. Ask the owner to check the Mac.") };
    const locked = state === "locked";

    if (action === "windows" || action === "snapshot") return { input: { ...input, locked } };
    const { window_id, ref_id } = input;
    const proof = this.#proof(this.#last, state, app, window_id, ref_id);

    if (!proof) {
      this.#last = undefined;

      return { refusal: changed() };
    }

    return { input: { app, action, window_id, ref_id, locked, controlRole: proof.role } };
  }

  async call(params: AutomationCall, signal: AbortSignal, next: DesktopNativeCall, grant?: DesktopReadGrant) {
    if (this.#busy) return refused("Another background action is in progress. Wait for it to finish.");
    this.#busy = true;

    try {
      return await this.#execute(params, signal, next, grant);
    } finally {
      this.#busy = false;
    }
  }

  async #execute(params: AutomationCall, signal: AbortSignal, next: DesktopNativeCall, grant?: DesktopReadGrant) {
    const input = backgroundArgs.parse(params.arguments);
    const { app, action } = input;
    const previous = this.#last;
    this.#last = undefined;

    if (!grant?.live()) return refused("Background access expired. Ask the owner for access.");
    const { live } = grant;
    const state = grant.locked ? "locked" : "on_console";
    const revision = this.monitor.revision;

    const active = () =>
      !signal.aborted && live() && this.monitor.read() === state && this.monitor.revision === revision;

    if (!active()) return changed();
    const apps = await next({ name: "desktop_list_apps", arguments: { app } }, signal, active);

    if (!active()) return changed();
    const { owner, error } = backgroundOwner(apps, app);

    if (!owner) return backgroundFailure(apps, grant.locked) ?? refused(error);
    const list = { name: "desktop_list_windows", arguments: { app } };
    const listing = await next(list, signal, active);

    if (!active()) return changed();
    const { windows, refusal } = backgroundWindows(listing, owner, grant.locked);

    if (refusal) return refusal;

    if (input.action === "windows") {
      const data = windows.map(({ id, title }) => ({ window_id: id, title }));

      return {
        content: [{ type: "text", text: JSON.stringify(data) }],
        structuredContent: { windows: data },
      } satisfies CallToolResult;
    }

    const { window_id } = input;
    const matches = windows.filter((win) => win.id === window_id);
    const window = desktopWindowIdentity.safeParse(matches[0]).data;

    if (!window || matches.length !== 1) return changed();

    if (input.action === "snapshot") {
      const args = { app, window_id, ...(grant.interactiveOnly && { interactive_only: true }) };
      const result = await next({ name: "desktop_snapshot", arguments: args }, signal, active);
      const data = snapshot.safeParse(nativeData(result, "snapshot")).data;

      if (!active()) return changed();

      if (!result || !data || data.app !== app || data.window.id !== window_id)
        return (
          backgroundFailure(result, grant.locked) ??
          refused("macOS did not return a verified window tree. Ask the owner to check the app.")
        );
      this.#last = { app, window, snapshot: data.snapshot_id, bundle: owner.bundle_id, state, live, revision };

      return result;
    }

    const { ref_id } = input;
    const proof = this.#proof(previous, state, app, window_id, ref_id);

    if (
      !proof ||
      proof.role !== grant.controlRole ||
      previous?.bundle !== owner.bundle_id ||
      !sameDesktopWindow(previous.window, window) ||
      !active()
    )
      return changed();

    // A native failure can follow delivery. Never retry or switch to physical input.
    const result = await next(
      {
        name: action === "click" ? "desktop_click" : "desktop_set_value",
        arguments: { ref_id, ...(input.action === "set_value" && { value: input.value }) },
      },
      signal,
      active,
    );

    return result ?? refused("Canopy could not verify delivery. Check the app before continuing.");
  }
}
