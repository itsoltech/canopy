import { type BrowserWindow, ipcMain } from "electron";
import { randomBytes } from "node:crypto";
import { openShellEnvelope, VisualFrameInbox, type VisualTheme } from "@canopy/domain/visuals";
import { Schema, Result } from "effect";
import { compileViewer } from "./html-viewer-document.ts";
import { createViewerWindow, stopViewerFrames } from "./html-viewer-window.ts";
import { htmlViewerScheme, registerHtmlViewerScheme, viewerSession } from "./html-viewer-session.ts";

registerHtmlViewerScheme();

const EnvelopeInput = Schema.String.check(Schema.isMaxLength(8448));

/** One viewer, one ephemeral session. No app-session cookies, storage, permissions or network. */
export class HtmlViewer {
  private viewer: BrowserWindow | undefined;
  private token = "";
  private lastResponse = 0;
  private inbox = new VisualFrameInbox(new Map(), true);
  private document = { url: "", html: "" };
  private readonly session = viewerSession(() => this.document);

  constructor() {
    ipcMain.on("canopy:agent-html-message", (event, raw: string) => {
      if (!this.viewer || event.sender !== this.viewer.webContents || event.senderFrame !== event.sender.mainFrame)
        return;
      const bounded = Schema.decodeUnknownResult(EnvelopeInput)(raw);

      if (Result.isFailure(bounded)) return;
      const message = openShellEnvelope(bounded.success, this.token);
      const parsed = message !== undefined && this.inbox.receive(message, Date.now());

      if (!parsed) return;
      this.lastResponse = Date.now();

      if (parsed.type === "escape") this.viewer.close();

      if (parsed.type === "render_error") this.fail();
    });
  }

  async open(specJson: string, title: string, theme: VisualTheme) {
    await this.session.configured;
    const mounted = await compileViewer(specJson, title, theme);

    if (mounted.kind !== "ready") throw new Error("Couldn't open this visual.");
    this.token = mounted.token;
    this.lastResponse = Date.now();
    const target = createViewerWindow(this.session.isolated);
    this.viewer = target;

    const watchdog = setInterval(() => {
      if (!target.isDestroyed() && Date.now() - this.lastResponse > 10000) this.fail();
    }, 1000);

    target.webContents.on("render-process-gone", () => {
      if (this.viewer === target) this.fail();
    });
    target.once("closed", () => {
      clearInterval(watchdog);

      if (this.viewer !== target) return;
      this.viewer = undefined;
      this.token = "";
      this.document = { url: "", html: "" };
      void this.session.isolated.clearStorageData();
    });
    this.load(target, mounted.html);
  }

  private load(target: BrowserWindow, html: string) {
    this.document = { html, url: `${htmlViewerScheme}://viewer/${randomBytes(18).toString("hex")}` };
    // A hostile loop can keep load pending forever. The browser-process watchdog owns its lifetime.
    void target.loadURL(this.document.url).catch(() => {});
  }

  private fail() {
    const target = this.viewer;

    if (!target || target.isDestroyed()) return;
    this.viewer = undefined;
    this.token = "";
    stopViewerFrames(target);

    const stopped = createViewerWindow(this.session.isolated);
    this.viewer = stopped;
    target.destroy();
    this.load(
      stopped,
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><p>This visual stopped responding.</p>',
    );
  }
}
