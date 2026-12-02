import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, screen } from "electron";
import { desktopPluginWidgetSize, type DesktopPluginWidgetFrame, type DesktopStatus } from "@canopy/ui/desktop";
import { isTrustedDesktopEvent } from "../src/desktop-window.ts";
import { pluginWidgetPngPrefix, pluginWidgetsSupported } from "../src/plugin-widget-channels.ts";
import { PluginWidgets } from "../src/plugin-widgets.ts";

app.setPath("userData", join(app.getAppPath(), "profile"));

app.on("window-all-closed", () => {});

const origin = process.env["CANOPY_TEST_PLUGIN_WIDGET_ORIGIN"] ?? "";

const status: DesktopStatus = {
  mode: "local",
  phase: "running",
  worker: "offline",
  clis: { claude: false, codex: false, grok: false, agy: false },
  webUrl: origin,
  gatewayUrl: "https://first.example",
  allowNetwork: false,
  bindHost: "127.0.0.1",
};

function applicationWindow() {
  return new BrowserWindow({
    show: false,
    webPreferences: {
      preload: join(app.getAppPath(), "dist/fixture-preload.cjs"),
      nodeIntegrationInSubFrames: true,
      sandbox: true,
      contextIsolation: true,
    },
  });
}

function widgetWindow() {
  return new Promise<BrowserWindow>((resolve) =>
    app.once("browser-window-created", (_event, target) => resolve(target)),
  );
}

async function raster(target: BrowserWindow, width: number): Promise<string> {
  return target.webContents.executeJavaScript(`(() => {
    const canvas = document.createElement("canvas");
    canvas.width = ${width};
    canvas.height = 192;
    const context = canvas.getContext("2d");
    context.fillStyle = "red";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  })()`);
}

async function checkImage(target: BrowserWindow, check: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await target.webContents.executeJavaScript(check)) return;
    await delay(25);
  }

  assert.fail(`Widget image condition did not become true: ${check}`);
}

async function verify() {
  const owner = applicationWindow();
  const settings = applicationWindow();
  const widgets = new PluginWidgets();
  widgets.register((event) => {
    if (!isTrustedDesktopEvent(event, [owner, settings], "", origin)) throw new Error("Untrusted desktop request");
  });
  widgets.track(owner.webContents);
  widgets.statusChanged(status);
  await Promise.all([owner.loadURL(origin), settings.loadURL(origin)]);

  const displays = await owner.webContents.executeJavaScript("window.widgetFixture.displays()");
  const display = screen.getPrimaryDisplay();
  assert.equal(displays[0]?.id, display.id);

  const png = await raster(owner, 192);

  const frame: DesktopPluginWidgetFrame = {
    id: "a".repeat(64),
    png,
    placement: { enabled: true, display: Number.MAX_SAFE_INTEGER, x: 1, y: 1 },
  };

  const publish = (frames: DesktopPluginWidgetFrame[]) =>
    owner.webContents.executeJavaScript(`window.widgetFixture.setFrames(${JSON.stringify(frames)})`);

  const openWidget = async () => {
    const opened = widgetWindow();
    await publish([frame]);

    return opened;
  };

  await assert.rejects(
    settings.webContents.executeJavaScript(`window.widgetFixture.setFrames(${JSON.stringify([frame])})`),
    /Untrusted desktop widget request/,
  );
  await assert.rejects(
    owner.webContents.executeJavaScript(`frames[0].widgetFixture.setFrames(${JSON.stringify([frame])})`),
    /Untrusted desktop request/,
  );
  await assert.rejects(publish([{ ...frame, png: await raster(owner, 191) }]), /Invalid desktop widget frames/);
  await assert.rejects(publish([frame, frame]), /Invalid desktop widget frames/);

  const target = await openWidget();
  await checkImage(target, 'document.querySelector("img").naturalWidth === 192');
  assert.ok(target.isVisible());

  if (pluginWidgetsSupported) {
    assert.ok(target.isAlwaysOnTop());
    assert.equal(target.isFocused(), false);
    owner.show();
    owner.minimize();
  }

  const { workArea: area } = display;
  const size = Math.min(desktopPluginWidgetSize, area.width, area.height);
  assert.deepEqual(target.getBounds(), {
    x: area.x + area.width - size,
    y: area.y + area.height - size,
    width: size,
    height: size,
  });

  await publish([{ ...frame, placement: { ...frame.placement, x: 0, y: 0 } }]);
  assert.deepEqual(target.getBounds(), { x: area.x, y: area.y, width: size, height: size });
  assert.ok(target.isVisible());

  await publish([{ ...frame, png: png.slice(0, pluginWidgetPngPrefix.length + 44) }]);
  await checkImage(target, '!document.querySelector("img").hasAttribute("src")');
  await publish([]);
  assert.ok(target.isDestroyed());

  // Invalidate while the native document is finishing, before loadURL's continuation can show it.
  const cancelled = new Promise<BrowserWindow>((resolve) => {
    app.once("browser-window-created", (_event, widget) => {
      widget.webContents.once("did-finish-load", () => {
        assert.equal(widget.isVisible(), false);
        widgets.invalidate();
        resolve(widget);
      });
    });
  });

  await publish([frame]);
  assert.ok((await cancelled).isDestroyed());
  await assert.rejects(publish([frame]), /Untrusted desktop widget request/);

  await owner.loadURL(origin);
  const reloading = await openWidget();
  await owner.loadURL(origin);
  assert.ok(reloading.isDestroyed());

  const switching = await openWidget();
  widgets.statusChanged({ ...status, gatewayUrl: "https://second.example" });
  assert.ok(switching.isDestroyed());
  await assert.rejects(publish([frame]), /Untrusted desktop widget request/);

  await owner.loadURL(origin);
  const crashing = await openWidget();
  const crashed = once(owner.webContents, "render-process-gone");
  owner.webContents.forcefullyCrashRenderer();
  await crashed;
  assert.ok(crashing.isDestroyed());
}

void app
  .whenReady()
  .then(verify)
  .then(
    () => app.exit(0),
    (error: Error) => {
      console.error(error);
      app.exit(1);
    },
  );
