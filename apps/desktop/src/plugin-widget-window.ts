import { app, BrowserWindow, session, type Rectangle, type Session } from "electron";
import { join } from "node:path";
import { desktopPluginWidgetSize, type DesktopPluginWidgetPlacement } from "@canopy/ui/desktop";
import { pluginWidgetChannels, pluginWidgetPngPrefix } from "./plugin-widget-channels.ts";
import { sendWindowMessage } from "./window-message.ts";

const documentUrl = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>html,body{margin:0;overflow:hidden}img{display:block;width:100vw;height:100vh}</style>
</head><body><img alt="" draggable="false"></body></html>`)}`;

let isolated: Session | undefined;

function widgetSession() {
  if (isolated) return isolated;

  isolated = session.fromPartition("canopy-plugin-widgets");
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, ({ resourceType, url }, callback) =>
    callback({
      cancel:
        !(resourceType === "mainFrame" && url === documentUrl) &&
        !(resourceType === "image" && url.startsWith(pluginWidgetPngPrefix)),
    }),
  );

  return isolated;
}

export function pluginWidgetBounds(area: Rectangle, placement: DesktopPluginWidgetPlacement): Rectangle {
  const size = Math.min(desktopPluginWidgetSize, area.width, area.height);

  return {
    x: area.x + Math.round(placement.x * (area.width - size)),
    y: area.y + Math.round(placement.y * (area.height - size)),
    width: size,
    height: size,
  };
}

export class PluginWidgetWindow {
  readonly target: BrowserWindow;
  #loaded = false;
  #png: string;
  placement: DesktopPluginWidgetPlacement;

  constructor(bounds: Rectangle, placement: DesktopPluginWidgetPlacement, png: string) {
    this.placement = placement;
    this.#png = png;
    this.target = new BrowserWindow({
      ...bounds,
      title: "Canopy widget",
      frame: false,
      roundedCorners: false,
      transparent: true,
      hasShadow: false,
      show: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      ...(process.platform === "darwin" && { type: "panel" }),
      webPreferences: {
        session: widgetSession(),
        preload: join(app.getAppPath(), "dist/plugin-widget-preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        devTools: false,
      },
    });

    const target = this.target;
    target.removeMenu();
    target.setIgnoreMouseEvents(true);

    if (process.platform === "darwin") target.excludedFromShownWindowsMenu = true;

    const contents = target.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-frame-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.once("render-process-gone", () => this.destroy());
    contents.once("preload-error", () => this.destroy());
    void target
      .loadURL(documentUrl)
      .then(() => {
        if (target.isDestroyed()) return;
        this.#loaded = true;
        this.#paint();
        target.showInactive();
      })
      .catch(() => this.destroy());
  }

  replace(placement: DesktopPluginWidgetPlacement, png: string) {
    this.placement = placement;

    if (this.#png === png) return;
    this.#png = png;

    if (this.#loaded) this.#paint();
  }

  position(bounds: Rectangle) {
    const current = this.target.getBounds();

    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    )
      this.target.setBounds(bounds);
  }

  destroy() {
    if (!this.target.isDestroyed()) this.target.destroy();
  }

  #paint() {
    sendWindowMessage(this.target, (contents) => contents.send(pluginWidgetChannels.paint, this.#png));
  }
}
