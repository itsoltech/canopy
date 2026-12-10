import { ipcMain, screen, type IpcMainInvokeEvent, type WebContents } from "electron";
import type { DesktopPluginWidgetFrame, DesktopPluginWidgetPlacement, DesktopStatus } from "@canopy/ui/desktop";
import { activityNotchDisplays } from "./activity-notch-window.ts";
import { pluginWidgetChannels } from "./plugin-widget-channels.ts";
import { decodePluginWidgetFrames } from "./plugin-widget-frames.ts";
import { pluginWidgetBounds, PluginWidgetWindow } from "./plugin-widget-window.ts";
import { sendWebContentsMessage } from "./window-message.ts";
import { isApplicationPage } from "./window-permissions.ts";

function widgetBounds(placement: DesktopPluginWidgetPlacement) {
  const display = screen.getAllDisplays().find(({ id }) => id === placement.display) ?? screen.getPrimaryDisplay();

  return pluginWidgetBounds(display.workArea, placement);
}

export class PluginWidgets {
  readonly #widgets = new Map<string, PluginWidgetWindow>();
  #source: WebContents | undefined;
  #status: DesktopStatus | undefined;
  #committed = false;
  #navigating = false;

  register(authorize: (event: IpcMainInvokeEvent) => void) {
    const authorizeSource = (event: IpcMainInvokeEvent) => {
      authorize(event);

      if (
        event.sender !== this.#source ||
        !this.#canPublish() ||
        !isApplicationPage(event.senderFrame?.url ?? "", this.#status?.webUrl)
      )
        throw new Error("Untrusted desktop widget request");
    };

    ipcMain.handle(pluginWidgetChannels.setFrames, (event, raw: readonly DesktopPluginWidgetFrame[]) => {
      authorizeSource(event);
      this.#replace(decodePluginWidgetFrames(raw));
    });

    ipcMain.handle(pluginWidgetChannels.displays, (event) => {
      authorizeSource(event);

      return activityNotchDisplays();
    });

    screen.on("display-added", this.#displayChanged);
    screen.on("display-removed", this.#displayChanged);
    screen.on("display-metrics-changed", this.#displayChanged);
  }

  track(source: WebContents) {
    this.invalidate();
    this.#source = source;
    this.#navigating = false;

    source.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (this.#source !== source || !isMainFrame || isSameDocument) return;
      this.#navigating = true;
      this.#clear();
    });
    source.on("did-navigate", () => {
      if (this.#source !== source) return;
      this.#navigating = false;
      this.#committed = true;
    });
    source.on("did-stop-loading", () => {
      if (this.#source === source) this.#navigating = false;
    });
    source.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (this.#source === source && isMainFrame && !isApplicationPage(url, this.#status?.webUrl)) this.#clear();
    });
    source.on("render-process-gone", () => {
      if (this.#source === source) this.invalidate();
    });
    source.once("destroyed", () => {
      if (this.#source !== source) return;
      this.#source = undefined;
      this.invalidate();
    });
  }

  statusChanged(next: DesktopStatus) {
    const previous = this.#status;
    this.#status = next;

    if (
      previous &&
      (next.mode !== previous.mode ||
        next.gatewayUrl !== previous.gatewayUrl ||
        next.webUrl !== previous.webUrl ||
        (next.needsPairing && !previous.needsPairing))
    )
      this.invalidate();
    else if (next.phase !== "running") this.#clear();
  }

  invalidate() {
    this.#committed = false;
    this.#clear();
  }

  #canPublish() {
    const source = this.#source;
    const status = this.#status;

    return (
      this.#committed &&
      !this.#navigating &&
      source &&
      !source.isDestroyed() &&
      status?.phase === "running" &&
      !status.needsPairing &&
      isApplicationPage(source.getURL(), status.webUrl)
    );
  }

  #clear() {
    for (const widget of this.#widgets.values()) widget.destroy();
    this.#widgets.clear();
  }

  #replace(frames: readonly DesktopPluginWidgetFrame[]) {
    const enabled = frames.filter(({ placement }) => placement.enabled);
    const ids = new Set(enabled.map(({ id }) => id));

    for (const [id, widget] of this.#widgets) {
      if (!ids.has(id)) widget.destroy();
    }

    for (const { id, png, placement } of enabled) {
      const bounds = widgetBounds(placement);
      const widget = this.#widgets.get(id);

      if (widget) {
        widget.position(bounds);
        widget.replace(placement, png);
      } else {
        const next = new PluginWidgetWindow(bounds, placement, png);
        this.#widgets.set(id, next);
        next.target.once("closed", () => this.#widgets.delete(id));
      }
    }
  }

  #displayChanged = () => {
    for (const widget of this.#widgets.values()) widget.position(widgetBounds(widget.placement));

    if (this.#canPublish())
      sendWebContentsMessage(this.#source, (contents) =>
        contents.send(pluginWidgetChannels.displaysChanged, activityNotchDisplays()),
      );
  };
}
