import { expect, test } from "bun:test";
import type { MediaAccessPermissionRequest, Session, WebContents } from "electron";
import { allowedPermission, attachWindowPermissions } from "../src/window-permissions.ts";

const setupOrigin = "http://127.0.0.1:41234";
const webOrigin = "http://127.0.0.1:41235";
const thread = `${webOrigin}/threads/123`;
const app = { setupOrigin, webOrigin, mainFrameUrl: thread };

interface PermissionHandlers {
  check?: Parameters<Session["setPermissionCheckHandler"]>[0];
  request?: Parameters<Session["setPermissionRequestHandler"]>[0];
}

function mediaPermissions(mac?: Parameters<typeof attachWindowPermissions>[4]) {
  const handlers: PermissionHandlers = {};

  const session = {
    setPermissionCheckHandler(handler) {
      handlers.check = handler;
    },
    setPermissionRequestHandler(handler) {
      handlers.request = handler;
    },
  } satisfies Pick<Session, "setPermissionCheckHandler" | "setPermissionRequestHandler">;

  const page = { url: thread, needsPairing: false };
  // SAFETY: the permission handlers only compare frame identity and read the document URL.
  const contents = () => ({ getURL: () => page.url, mainFrame: {} }) as WebContents;
  const main = contents();
  attachWindowPermissions(
    session,
    webOrigin,
    () => ({ phase: "running", webUrl: webOrigin, needsPairing: page.needsPairing }),
    () => main,
    mac,
  );
  const { check, request } = handlers;

  if (!check || !request) throw new Error("Missing Electron permission handlers");

  const capture = (patch: Partial<MediaAccessPermissionRequest> = {}, sender = main) => {
    const details: MediaAccessPermissionRequest = {
      isMainFrame: true,
      requestingUrl: page.url,
      securityOrigin: `${webOrigin}/`,
      mediaTypes: ["audio"],
      ...patch,
    };

    return new Promise<boolean>((resolve) => request(sender, "media", resolve, details));
  };

  return { check, capture, main, page, otherWindow: contents() };
}

test("the shared desktop session only grants audio to the running application's main frame", async () => {
  const { main, page, check, capture, otherWindow } = mediaPermissions();
  const audio = { isMainFrame: true, requestingUrl: thread, mediaType: "audio" } as const;
  expect(check(main, "media", webOrigin, audio)).toBe(true);
  expect(await capture()).toBe(true);
  expect(check(otherWindow, "media", webOrigin, audio)).toBe(false);
  expect(await capture({}, otherWindow)).toBe(false);
  expect(check(main, "media", webOrigin, { ...audio, isMainFrame: false })).toBe(false);
  expect(await capture({ isMainFrame: false })).toBe(false);
  expect(check(main, "media", setupOrigin, audio)).toBe(false);
  expect(check(main, "media", webOrigin, { ...audio, securityOrigin: setupOrigin })).toBe(false);
  expect(await capture({ securityOrigin: setupOrigin })).toBe(false);
  expect(await capture({ requestingUrl: `${webOrigin}/desktop` })).toBe(false);
  expect(check(main, "media", webOrigin, { ...audio, mediaType: "video" })).toBe(false);
  expect(check(main, "media", webOrigin, { ...audio, mediaType: "unknown" })).toBe(false);
  expect(await capture({ mediaTypes: [] })).toBe(false);
  expect(await capture({ mediaTypes: ["video"] })).toBe(false);
  expect(await capture({ mediaTypes: ["audio", "video"] })).toBe(false);
  page.needsPairing = true;
  expect(await capture()).toBe(false);
  page.needsPairing = false;

  for (const url of [`${webOrigin}/desktop?settings=1`, `blob:${webOrigin}/id`, "https://example.com/"]) {
    page.url = url;
    expect(await capture()).toBe(false);
    expect(check(main, "media", webOrigin, { ...audio, requestingUrl: url })).toBe(false);
  }
});

test("macOS prompts only for trusted audio requests and rechecks the document after consent", async () => {
  const prompts: string[] = [];

  const { capture, page } = mediaPermissions({
    getMediaAccessStatus: () => "not-determined",
    askForMediaAccess: async (device) => {
      prompts.push(device);

      return true;
    },
  });

  expect(await capture({ mediaTypes: ["video"] })).toBe(false);
  expect(await capture({ isMainFrame: false })).toBe(false);
  expect(prompts).toEqual([]);
  expect(await capture()).toBe(true);
  expect(prompts).toEqual(["microphone"]);
  const pending = capture();
  page.url = `${webOrigin}/desktop`;
  expect(await pending).toBe(false);

  const denied = mediaPermissions({ getMediaAccessStatus: () => "denied", askForMediaAccess: async () => true });
  expect(await denied.capture()).toBe(false);
});

test("app and setup pages may write to the clipboard and show notifications", () => {
  for (const permission of ["clipboard-sanitized-write", "notifications"]) {
    expect(allowedPermission(permission, thread, app)).toBe(true);
    const mainFrameUrl = `${setupOrigin}/desktop`;
    expect(allowedPermission(permission, mainFrameUrl, { setupOrigin, webOrigin: undefined, mainFrameUrl })).toBe(true);
  }
});

test("only the application main frame may request full screen", () => {
  expect(allowedPermission("fullscreen", thread, app)).toBe(true);
  expect(allowedPermission("fullscreen", webOrigin, app)).toBe(true);
  expect(allowedPermission("fullscreen", thread, { ...app, mainFrameUrl: undefined })).toBe(false);
  expect(allowedPermission("fullscreen", thread, { ...app, webOrigin: undefined })).toBe(false);

  for (const page of [
    `${webOrigin}/desktop?settings=1`,
    `${setupOrigin}/desktop`,
    "https://example.com",
    "about:blank",
  ]) {
    expect(allowedPermission("fullscreen", page, app)).toBe(false);
    expect(allowedPermission("fullscreen", webOrigin, { ...app, mainFrameUrl: page })).toBe(false);
  }
});

test("app pages are denied other browser permissions", () => {
  for (const permission of [
    "clipboard-read",
    "media",
    "geolocation",
    "openExternal",
    "midi",
    "pointerLock",
    "automatic-fullscreen",
    "display-capture",
    "Notifications",
    "",
  ])
    expect(allowedPermission(permission, thread, app)).toBe(false);
});

test("other origins and malformed URLs get no permission", () => {
  for (const permission of ["clipboard-sanitized-write", "notifications"])
    for (const url of [
      "https://example.com",
      "http://127.0.0.1:9999",
      "http://localhost:41235",
      "https://127.0.0.1:41235",
      "",
      "not a url",
    ])
      expect(allowedPermission(permission, url, app)).toBe(false);
});
