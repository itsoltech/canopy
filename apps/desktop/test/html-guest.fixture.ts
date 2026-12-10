import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { join } from "node:path";
import { app, type BrowserWindow, type WebContents } from "electron";
import type { DesktopHtmlEvent, DesktopBridge } from "@canopy/ui/desktop";
import { AppRoutes } from "../src/app-routes.ts";
import { createDesktopWindow, isTrustedDesktopEvent } from "../src/desktop-window.ts";
import { DocumentPolicy } from "../src/document-policy.ts";
import { registerHtmlViewer } from "../src/html-viewer-launcher.ts";
import { registerHtmlViewerScheme } from "../src/html-viewer-session.ts";
import { QuitGuard } from "../src/quit-guard.ts";
import { systemQuitClock } from "../src/quit-machine.ts";
import { DesktopWebSession } from "../src/web-session.ts";
import { registerAppearanceIpc } from "../src/window-appearance.ts";

app.setPath("userData", join(app.getAppPath(), "profile"));

registerHtmlViewerScheme();

const origin = process.env["CANOPY_TEST_HTML_ORIGIN"]!;

const specJson = JSON.stringify({
  html: `<style>body{margin:0;height:300px}button{width:120px;height:60px}
    :root[data-reduced-motion="true"] body{min-height:320px}</style>
    <button>Expand</button><script>document.querySelector('button').addEventListener('click', () => {
      document.body.style.height = '613px';
    });</script>`,
});

function applicationWindow() {
  return createDesktopWindow({
    appRoutes: new AppRoutes(),
    productName: "Canopy",
    iconPath: "",
    quitGuard: new QuitGuard(
      "immediately",
      {
        clock: systemQuitClock,
        shortcut: "Ctrl+Q",
        repeatTiming: () => null,
        emit() {},
        quit() {},
        log() {},
      },
      process.platform,
    ),
    enrollmentReady: new Set(),
    quitting: () => false,
    setupOrigin: () => origin,
    webUrl: () => origin,
  });
}

type Mount = Awaited<ReturnType<NonNullable<DesktopBridge["mountAgentHtml"]>>>;

function mount(owner: BrowserWindow, id: string): Promise<Mount> {
  const input = { id, title: "Interactive HTML", specJson };

  return owner.webContents.executeJavaScript(`window.canopyDesktop.mountAgentHtml(${JSON.stringify(input)})`);
}

function appendGuest(target: BrowserWindow, mount: Mount): Promise<void> {
  return target.webContents.executeJavaScript(`(() => {
    const guest = document.createElement('webview');
    guest.partition = ${JSON.stringify(mount.partition)};
    guest.src = ${JSON.stringify(mount.url)};
    guest.style.cssText = 'display:flex;width:400px;height:180px';
    document.body.replaceChildren(guest);
  })()`);
}

async function attachGuest(owner: BrowserWindow, mount: Mount) {
  const attached = new Promise<WebContents>((resolve) =>
    owner.webContents.once("did-attach-webview", (_, guest) => resolve(guest)),
  );

  await appendGuest(owner, mount);

  return attached;
}

async function waitForEvent(owner: BrowserWindow, expected: DesktopHtmlEvent | { id: string; type: "error" }) {
  const condition = `window.htmlEvents.some(event => Object.entries(${JSON.stringify(expected)})
    .every(([key, value]) => event[key] === value))`;

  for (let attempt = 0; attempt < 100; attempt++) {
    if (await owner.webContents.executeJavaScript(condition)) return;
    await delay(50);
  }

  assert.fail(`Missing HTML event ${JSON.stringify(expected)}`);
}

async function verify() {
  const owner = applicationWindow();
  const other = applicationWindow();

  const trusted = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
    assert.ok(isTrustedDesktopEvent(event, [owner, other], origin, origin));
  };

  registerAppearanceIpc(trusted);
  registerHtmlViewer(trusted);
  const policy = new DocumentPolicy(new DesktopWebSession(() => origin));
  policy.attach(owner.webContents.session, () => [origin]);
  await Promise.all([owner.loadURL(origin), other.loadURL(origin)]);
  await owner.webContents.executeJavaScript(`{
    window.htmlEvents = [];
    void window.canopyDesktop.onAgentHtml(event => window.htmlEvents.push(event));
  }`);

  const first = await mount(owner, "first");

  // The other trusted window presents the right URL and partition, but does not own this mount.
  const rejected = new Promise<boolean>((resolve) =>
    other.webContents.once("will-attach-webview", (event) => resolve(event.defaultPrevented)),
  );

  await appendGuest(other, first);
  assert.equal(await rejected, true);

  const guest = await attachGuest(owner, first);
  await waitForEvent(owner, { id: "first", type: "height", height: 300 });
  assert.equal(guest.getType(), "webview");
  assert.notEqual(guest.session, owner.webContents.session);
  assert.equal(guest.session.isPersistent(), false);
  assert.equal(await guest.executeJavaScript("typeof window.canopyDesktop"), "undefined");

  const authoredFrame = guest.mainFrame.frames[0];
  assert.ok(authoredFrame);
  assert.deepEqual(
    await authoredFrame.executeJavaScript("[self.origin, typeof window.canopyDesktop, typeof require]"),
    ["null", "undefined", "undefined"],
  );

  owner.focus();
  owner.webContents.debugger.attach();

  for (const type of ["mousePressed", "mouseReleased"]) {
    await owner.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
      type,
      x: 30,
      y: 30,
      button: "left",
      clickCount: 1,
    });
  }

  await waitForEvent(owner, { id: "first", type: "height", height: 613 });

  for (const type of ["keyDown", "keyUp"]) {
    await owner.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
      type,
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    });
  }

  owner.webContents.debugger.detach();
  await waitForEvent(owner, { id: "first", type: "escape" });

  const retired = once(guest, "destroyed");
  const second = await mount(owner, "second");
  await retired;
  await waitForEvent(owner, { id: "first", type: "replaced" });
  assert.notEqual(second.url, first.url);
  await owner.webContents.executeJavaScript(`window.canopyDesktop.commandAgentHtml("second", {
    type: "host", message: { type: "reduced_motion", reduced: true }
  })`);
  const secondGuest = await attachGuest(owner, second);
  await waitForEvent(owner, { id: "second", type: "height", height: 320 });
  secondGuest.forcefullyCrashRenderer();
  await waitForEvent(owner, { id: "second", type: "error" });
  assert.equal(owner.webContents.isCrashed(), false);

  await owner.webContents.executeJavaScript(
    `window.canopyDesktop.openAgentHtml(${JSON.stringify(specJson)}, 'Interactive HTML')`,
  );
}

void app
  .whenReady()
  .then(verify)
  .then(
    () => app.quit(),
    (error: Error) => {
      console.error(error);
      app.exit(1);
    },
  );
