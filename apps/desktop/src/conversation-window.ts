import {
  app,
  screen,
  session,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type Session,
  type WebContents,
} from "electron";
import { join } from "node:path";
import type { DesktopWebSession } from "./web-session.ts";
import type { DocumentPolicy } from "./document-policy.ts";
import { windowContents } from "./window-message.ts";

export function conversationOptions(sender: WebContents): BrowserWindowConstructorOptions {
  const parent = BrowserWindow.fromWebContents(sender);
  const display = parent ? screen.getDisplayMatching(parent.getBounds()) : screen.getPrimaryDisplay();
  const area = display.workArea;
  const margin = 16;
  const width = Math.min(520, area.width - margin * 2);
  const height = Math.min(480, area.height - margin * 2);

  return {
    width,
    height,
    x: area.x + area.width - width - margin,
    y: area.y + area.height - height - margin,
    minWidth: Math.min(width, 360),
    minHeight: Math.min(height, 340),
    title: "Canopy",
    frame: false,
    alwaysOnTop: true,
    fullscreenable: false,
    ...(process.platform === "darwin" && { type: "panel", acceptFirstMouse: true }),
  };
}

export const conversationPreload = () => join(app.getAppPath(), "dist/conversation-preload.cjs");

export function attachConversation(window: BrowserWindow, url: URL, openRoute: (path: string) => void) {
  const contents = window.webContents;

  const current = () => {
    if (windowContents(window) !== contents) return false;
    const page = URL.parse(contents.getURL());

    return page?.origin === url.origin && page.pathname === url.pathname;
  };

  if (process.platform === "darwin")
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });

  contents.ipc.on("canopy:conversation-return", (event) => {
    if (!current() || event.senderFrame !== contents.mainFrame) return;
    openRoute(url.pathname);
    window.close();
  });

  contents.on("render-process-gone", () => window.destroy());

  if (process.platform !== "darwin" && process.platform !== "win32") return;

  function setInput(mode: "chat" | "bar" | "pass") {
    // Ignoring the mouse alone leaves the focused window receiving keystrokes.
    if (mode !== "chat" && window.isFocused()) window.blur();

    if (window.isFocusable() !== (mode === "chat")) window.setFocusable(mode === "chat");
    window.setIgnoreMouseEvents(mode === "pass", { forward: true });
  }

  contents.ipc.on("canopy:conversation-input", (event, mode: string) => {
    if (!current() || event.senderFrame !== contents.mainFrame) return;

    if (mode === "chat" || mode === "bar" || mode === "pass") setInput(mode);
  });
  contents.on("did-start-navigation", (event) => {
    if (event.isMainFrame && !event.isSameDocument) setInput("chat");
  });
}

// Each visible conversation needs its own HTTP/1.1 connection pool for live streams and Stop.
// Reuse in-memory partitions after close, never one permanent Chromium session per conversation ID.
export class ConversationSessions {
  readonly #sessions: Session[] = [];

  constructor(
    private readonly auth: DesktopWebSession,
    private readonly policy: DocumentPolicy,
  ) {}

  acquire(contents: () => (WebContents | undefined)[], origin: () => string | undefined) {
    const busy = new Set(contents().map((page) => page?.session));
    const free = this.#sessions.find((entry) => !busy.has(entry));

    if (free) return free;
    const pool = session.fromPartition("canopy-conversation-" + this.#sessions.length);
    this.#sessions.push(pool);
    this.auth.attach(pool, contents);
    this.policy.attach(pool, () => [origin()]);

    const canCopy = (permission: string, url: string) =>
      permission === "clipboard-sanitized-write" && !!origin() && URL.parse(url)?.origin === origin();

    pool.setPermissionCheckHandler((_owner, permission, url) => canCopy(permission, url));
    pool.setPermissionRequestHandler((_page, permission, callback, details) =>
      callback(canCopy(permission, details.requestingUrl)),
    );
    pool.on("will-download", (event) => event.preventDefault());

    return pool;
  }
}

export async function copyConversationAppearance(source: Session, destination: Session, url: string) {
  const name = "canopy-appearance";
  const [theme] = await source.cookies.get({ url, name });

  if (theme) await destination.cookies.set({ url, name, value: theme.value, path: "/", sameSite: "lax" });
  else await destination.cookies.remove(url, name);
}
