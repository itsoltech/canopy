import type { DesktopStatus } from "@canopy/ui/desktop";
import type { Session, SystemPreferences, WebContents } from "electron";

/** Both setup and the web UI use copy actions and the Notification API fallback. */
const SHARED_PERMISSIONS = new Set(["clipboard-sanitized-write", "notifications"]);

export function isApplicationPage(url: string, origin: string | undefined): boolean {
  const page = URL.parse(url);

  return !!page && page.origin === origin && page.pathname !== "/desktop" && !page.pathname.startsWith("/desktop/");
}

/** Fonts belong to the application UI, never the setup page or an embedded origin. */
export function allowedFontAccess(url: string, appOrigin: string | undefined, mainFrame = true): boolean {
  if (!appOrigin || !mainFrame) return false;

  try {
    const requested = new URL(url);

    return requested.origin !== "null" && requested.origin === new URL(appOrigin).origin;
  } catch {
    return false;
  }
}

interface PermissionContext {
  setupOrigin: string;
  webOrigin: string | undefined;
  /** Present only for requests from the top-level document. */
  mainFrameUrl: string | undefined;
}

export function allowedPermission(
  permission: string,
  url: string,
  { setupOrigin, webOrigin, mainFrameUrl }: PermissionContext,
) {
  if (permission === "fullscreen")
    return !!mainFrameUrl && isApplicationPage(mainFrameUrl, webOrigin) && isApplicationPage(url, webOrigin);

  if (permission === "local-fonts")
    return !!mainFrameUrl && allowedFontAccess(mainFrameUrl, webOrigin) && allowedFontAccess(url, webOrigin);

  const origin = URL.parse(url)?.origin;

  return !!origin && (origin === setupOrigin || origin === webOrigin) && SHARED_PERMISSIONS.has(permission);
}

type MacMedia = Pick<SystemPreferences, "getMediaAccessStatus" | "askForMediaAccess">;

async function microphoneConsent(mac: MacMedia) {
  const status = mac.getMediaAccessStatus("microphone");

  return status === "not-determined" ? mac.askForMediaAccess("microphone") : status === "granted";
}

/** The main window, mode chooser and detached previews share one Electron session. */
export function attachWindowPermissions(
  session: Pick<Session, "setPermissionCheckHandler" | "setPermissionRequestHandler">,
  setupOrigin: string,
  currentStatus: () => Pick<DesktopStatus, "phase" | "needsPairing" | "webUrl">,
  mainContents: () => WebContents | undefined,
  mac?: MacMedia,
) {
  const context = (contents: WebContents | null, mainFrame: boolean) => ({
    setupOrigin,
    webOrigin: currentStatus().webUrl,
    mainFrameUrl: mainFrame ? contents?.getURL() : undefined,
  });

  function trustedMicrophoneFrame(contents: WebContents | null, url: string | undefined, origin: string | undefined) {
    const { phase, webUrl, needsPairing } = currentStatus();

    return (
      phase === "running" &&
      !needsPairing &&
      !!webUrl &&
      !!contents &&
      contents === mainContents() &&
      (origin === webUrl || origin === `${webUrl}/`) &&
      !!url &&
      url.startsWith(`${webUrl}/`) &&
      url === contents.getURL() &&
      isApplicationPage(url, webUrl)
    );
  }

  session.setPermissionCheckHandler((contents, permission, origin, details) => {
    if (permission !== "media") return allowedPermission(permission, origin, context(contents, details.isMainFrame));

    return (
      details.isMainFrame &&
      details.mediaType === "audio" &&
      trustedMicrophoneFrame(contents, details.requestingUrl, origin) &&
      (details.securityOrigin === undefined || URL.parse(details.securityOrigin)?.origin === currentStatus().webUrl)
    );
  });
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission !== "media") {
      callback(allowedPermission(permission, details.requestingUrl, context(contents, details.isMainFrame)));

      return;
    }

    if (
      !details.isMainFrame ||
      !("mediaTypes" in details) ||
      details.mediaTypes?.length !== 1 ||
      details.mediaTypes[0] !== "audio" ||
      !trustedMicrophoneFrame(contents, details.requestingUrl, details.securityOrigin)
    ) {
      callback(false);

      return;
    }

    if (!mac) {
      callback(true);

      return;
    }

    // The app may navigate, switch computers or close while the system prompt is visible.
    const frame = contents.mainFrame;
    void microphoneConsent(mac).then(
      (granted) =>
        callback(
          granted &&
            trustedMicrophoneFrame(contents, details.requestingUrl, details.securityOrigin) &&
            contents.mainFrame === frame,
        ),
      () => callback(false),
    );
  });
}
