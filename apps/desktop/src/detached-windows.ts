import { BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { Schema } from "effect";
import { isDesktopActivityRoute, type DesktopStatus } from "@canopy/ui/desktop";
import { isEntityId } from "@canopy/domain/computers";
import type { DocumentPolicy } from "./document-policy.ts";
import type { DesktopWebSession } from "./web-session.ts";
import {
  ConversationSessions,
  attachConversation,
  conversationOptions,
  conversationPreload,
  copyConversationAppearance,
} from "./conversation-window.ts";
import type { QuitGuard } from "./quit-guard.ts";
import { windowColors } from "./window-appearance.ts";
import { windowContents } from "./window-message.ts";

const parsePreview = Schema.decodeUnknownSync(
  Schema.String.check(
    Schema.isMaxLength(128 * 1024),
    Schema.isPattern(/^\/threads\/[a-z\d~-]{1,100}\/preview(?:#.*)?$/i),
  ),
);

export class DetachedWindows {
  readonly #sessions: ConversationSessions;
  readonly #windows = new Map<string, BrowserWindow>();

  constructor(
    private readonly icon: string,
    private readonly quitGuard: QuitGuard,
    private readonly openRoute: (path: string) => void,
    auth: DesktopWebSession,
    policy: DocumentPolicy,
  ) {
    this.#sessions = new ConversationSessions(auth, policy);
  }

  register(
    authorize: (event: IpcMainInvokeEvent) => void,
    mainContents: () => WebContents | undefined,
    currentStatus: () => DesktopStatus,
  ) {
    const open = (conversation: boolean) => async (event: IpcMainInvokeEvent, path: string) => {
      authorize(event);
      const status = currentStatus();

      if (event.sender !== mainContents() || !status.webUrl || status.phase !== "running" || status.needsPairing)
        throw new Error("Window is unavailable");

      const source = new URL(event.sender.getURL());

      if (source.origin !== new URL(status.webUrl).origin) throw new Error("Open this window from Canopy");

      if (conversation) {
        if (
          path !== source.pathname ||
          !isDesktopActivityRoute(path) ||
          !isEntityId(path.slice(path.lastIndexOf("/") + 1))
        )
          throw new Error("Open a conversation from its thread or bot");
      } else {
        const requested = new URL(parsePreview(path), source.origin);

        if (requested.pathname !== source.pathname + "/preview") throw new Error("Open a preview from its thread");
      }

      await this.#open(new URL(path, source.origin), event.sender, conversation, () => currentStatus().webUrl);
    };

    ipcMain.handle("canopy:open-preview-window", open(false));
    ipcMain.handle("canopy:open-conversation-window", open(true));
  }

  statusChanged(previous: DesktopStatus, next: DesktopStatus) {
    if (
      next.phase !== "running" ||
      next.needsPairing ||
      next.mode !== previous.mode ||
      next.webUrl !== previous.webUrl ||
      next.gatewayUrl !== previous.gatewayUrl
    )
      this.closeAll();
  }

  contents(): (WebContents | undefined)[] {
    return Array.from(this.#windows.values(), windowContents);
  }

  closeAll() {
    for (const window of this.#windows.values()) window.destroy();
    this.#windows.clear();
  }

  async #open(url: URL, sender: WebContents, conversation: boolean, origin: () => string | undefined) {
    const key = url.pathname;
    const existing = this.#windows.get(key);

    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();

      if (conversation) existing.showInactive();
      else {
        existing.show();
        existing.focus();
      }

      return;
    }

    const pool = conversation ? this.#sessions.acquire(() => this.contents(), origin) : sender.session;

    const window = new BrowserWindow({
      ...(conversation
        ? conversationOptions(sender)
        : { width: 1000, height: 720, minWidth: 360, minHeight: 360, title: "Preview" }),
      icon: this.icon,
      show: false,
      backgroundColor: windowColors().canvas,
      webPreferences: {
        session: pool,
        ...(conversation && { preload: conversationPreload() }),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
      },
    });

    this.#windows.set(key, window);
    this.quitGuard.attach(window);

    if (process.platform !== "darwin") window.setMenu(null);
    window.once("closed", () => this.#windows.delete(key));

    const contents = window.webContents;

    if (conversation) attachConversation(window, url, this.openRoute);

    // Keep each window on its original document. Only previews can open tool settings.
    const pageUrl = new URL(url.pathname, url.origin).href;
    const settingsUrl = new URL("/settings/agent-tools", url.origin).href;
    const allowDocument = (destination: string) => destination.split("#")[0] === pageUrl;
    contents.on("will-navigate", (event, destination) => {
      if (!allowDocument(destination)) event.preventDefault();
    });
    contents.on("will-frame-navigate", (details) => {
      if (!details.isMainFrame) details.preventDefault();
    });
    contents.on("will-redirect", (event, destination) => {
      if (!allowDocument(destination)) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url: destination }) => {
      if (!conversation && destination === settingsUrl) this.openRoute("/settings/agent-tools");

      return { action: "deny" };
    });

    try {
      if (conversation) await copyConversationAppearance(sender.session, pool, url.href);

      if (window.isDestroyed()) return;
      await window.loadURL(url.href);

      if (window.isDestroyed()) return;

      if (conversation) window.showInactive();
      else window.show();
    } catch (cause) {
      if (window.isDestroyed()) return;
      window.destroy();
      throw cause;
    }
  }
}
