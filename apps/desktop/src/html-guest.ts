import type { IpcMainEvent, WebContents } from "electron";
import { randomBytes } from "node:crypto";
import { Result, Schema } from "effect";
import {
  openShellEnvelope,
  SHELL_MESSAGE_CHARS,
  shellEnvelope,
  VisualFrameInbox,
  type VisualTheme,
} from "@canopy/domain/visuals";
import type { DesktopHtmlCommand, DesktopHtmlHostMessage, DesktopHtmlEvent } from "@canopy/ui/desktop";
import { permitHtmlGuest } from "./html-guest-gate.ts";
import { compileViewer } from "./html-viewer-document.ts";
import { htmlViewerScheme, viewerSession } from "./html-viewer-session.ts";
import { sendWebContentsMessage } from "./window-message.ts";

export { installHtmlGuestGate } from "./html-guest-gate.ts";

const partition = "canopy-inline-agent-html";
const envelopeInput = Schema.decodeUnknownResult(Schema.String.check(Schema.isMaxLength(SHELL_MESSAGE_CHARS)));

// Electron retains partition contexts until app exit. Reuse a single private context across mounts.
let document = { url: "", html: "", contentsId: -1 };
let session: ReturnType<typeof viewerSession> | undefined;

export class InlineHtmlGuest {
  private readonly lifetime = new AbortController();
  private readonly inbox = new VisualFrameInbox(new Map(), true);
  private readonly pending = new Map<DesktopHtmlHostMessage["type"], DesktopHtmlHostMessage>();
  private readonly url = `${htmlViewerScheme}://viewer/${randomBytes(24).toString("hex")}`;
  private guest: WebContents | undefined;
  private revoke: (() => void) | undefined;
  private watchdog: NodeJS.Timeout | undefined;
  private token = "";
  private ready = false;

  constructor(
    readonly owner: WebContents,
    readonly id: string,
  ) {}

  async start(specJson: string, title: string, theme: VisualTheme) {
    const { signal } = this.lifetime;
    signal.throwIfAborted();
    const mounted = await compileViewer(specJson, title, theme, signal);
    signal.throwIfAborted();

    if (mounted.kind !== "ready") throw new Error("Couldn't open this visual.");
    session ??= viewerSession(() => document, partition);
    await session.configured;
    signal.throwIfAborted();
    this.token = mounted.token;
    document = { url: this.url, html: mounted.html, contentsId: -1 };
    this.revoke = permitHtmlGuest(this.owner, {
      url: this.url,
      partition,
      session: session.isolated,
      attach: (guest) => this.attach(guest),
    });
    // Covers a missing attachment / handshake as well as a visual that stops sending heartbeats.
    this.watchdog = setTimeout(() => this.fail("This visual stopped responding."), 10000);

    return { url: this.url, partition };
  }

  stop() {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    this.revoke?.();
    this.revoke = undefined;
    clearTimeout(this.watchdog);
    this.token = "";
    this.pending.clear();

    if (document.url === this.url) {
      document = { url: "", html: "", contentsId: -1 };
      void session?.isolated.clearStorageData().catch(() => {});
    }

    const guest = this.guest;
    this.guest = undefined;

    if (guest && !guest.isDestroyed()) guest.close({ waitForBeforeUnload: false });
  }

  command({ message }: DesktopHtmlCommand) {
    if (this.lifetime.signal.aborted) return;

    if (this.ready) this.host(message);
    else this.pending.set(message.type, message);
  }

  private attach(guest: WebContents) {
    this.guest = guest;
    document.contentsId = guest.id;
    this.watchdog?.refresh();
    guest.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    guest.setWindowOpenHandler(() => ({ action: "deny" }));
    guest.on("will-frame-navigate", (event) => event.preventDefault());
    guest.on("will-redirect", (event) => event.preventDefault());
    guest.on("will-attach-webview", (event) => event.preventDefault());
    guest.ipc.on("canopy:agent-html-message", (event, raw: string) => this.receive(event, raw));
    guest.once("render-process-gone", () => this.fail("This visual stopped responding."));
    guest.once("preload-error", () => this.fail("Couldn't open this visual."));
    guest.once("destroyed", () => this.fail("This visual closed."));
    void guest.loadURL(this.url).catch(() => this.fail("Couldn't open this visual."));
  }

  private receive(event: IpcMainEvent, raw: string) {
    const guest = this.guest;

    if (
      !guest ||
      guest.isDestroyed() ||
      event.sender !== guest ||
      event.senderFrame !== guest.mainFrame ||
      event.senderFrame.url !== this.url
    )
      return;
    const bounded = envelopeInput(raw);

    if (Result.isFailure(bounded)) return;
    const payload = openShellEnvelope(bounded.success, this.token);
    const message = payload !== undefined && this.inbox.receive(payload, Date.now());

    if (!message) return;
    this.watchdog?.refresh();

    switch (message.type) {
      case "ready":
        this.ready = true;

        for (const queued of this.pending.values()) this.host(queued);
        this.pending.clear();
        this.emit({ id: this.id, type: "height", height: Math.round(message.height) });
        break;
      case "height":
        this.emit({ id: this.id, type: "height", height: Math.round(message.height) });
        break;
      case "escape":
        this.emit({ id: this.id, type: "escape" });
        break;
      case "render_error":
        this.fail("This visual couldn't be rendered.");
        break;
    }
  }

  private host(message: DesktopHtmlHostMessage) {
    sendWebContentsMessage(this.guest, (guest) => {
      if (guest.mainFrame.url === this.url) guest.send("canopy:agent-html-host", shellEnvelope(this.token, message));
    });
  }

  private emit(event: DesktopHtmlEvent) {
    sendWebContentsMessage(this.owner, (owner) => owner.send("canopy:agent-html-event", event));
  }

  private fail(message: string) {
    if (this.lifetime.signal.aborted) return;
    this.stop();
    this.emit({ id: this.id, type: "error", message });
  }
}
