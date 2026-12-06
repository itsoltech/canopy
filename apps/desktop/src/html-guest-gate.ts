import { app, type Session, type WebContents, type WebPreferences } from "electron";
import { join } from "node:path";

interface GuestGrant {
  url: string;
  partition: string;
  session: Session;
  attach: (guest: WebContents) => void;
}

const grants = new WeakMap<WebContents, GuestGrant>();

export function permitHtmlGuest(owner: WebContents, grant: GuestGrant) {
  grants.set(owner, grant);

  return () => {
    if (grants.get(owner) === grant) grants.delete(owner);
  };
}

/** Electron supplies default empty strings / false for absent webview attributes. */
function requestedOptions(params: Record<string, string>) {
  return Object.entries(params).some(([key, value]) => !["src", "partition", "instanceId"].includes(key) && value);
}

function guestPreferences(prefs: WebPreferences, grant: GuestGrant, zoomFactor: number) {
  for (const key of Object.keys(prefs)) Reflect.deleteProperty(prefs, key);
  Object.assign(prefs, {
    partition: grant.partition,
    zoomFactor,
    preload: join(app.getAppPath(), "dist/html-preload.cjs"),
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    webviewTag: false,
    disableDialogs: true,
    disablePopups: true,
    devTools: false,
    spellcheck: false,
    focusOnNavigation: false,
    // The guest's heartbeat must continue when its owner is in the background.
    backgroundThrottling: false,
  } satisfies WebPreferences & { disablePopups: boolean });
}

/** The launcher hands the single-use URL only to the owner's authorized main frame. */
export function installHtmlGuestGate(owner: WebContents) {
  const attaching = new WeakMap<WebContents, GuestGrant>();
  const claimed = new WeakSet<GuestGrant>();
  owner.on("will-attach-webview", (event, prefs, params) => {
    const grant = grants.get(owner);

    if (
      !grant ||
      claimed.has(grant) ||
      params["src"] !== grant.url ||
      params["partition"] !== grant.partition ||
      requestedOptions(params)
    ) {
      event.preventDefault();

      return;
    }

    claimed.add(grant);
    guestPreferences(prefs, grant, owner.zoomFactor);
    // Defer all document loading until the guest's own navigation guards and scoped IPC are installed.
    params["src"] = "";
    // Electron creates the guest synchronously after will-attach; did-attach may arrive after replacement.
    app.once("web-contents-created", (_event, guest) => {
      if (guest.getType() === "webview" && guest.hostWebContents === owner && guest.session === grant.session)
        attaching.set(guest, grant);
    });
  });
  owner.on("did-attach-webview", (_event, guest) => {
    const grant = attaching.get(guest);
    attaching.delete(guest);

    if (!grant || grants.get(owner) !== grant) {
      guest.close({ waitForBeforeUnload: false });

      return;
    }

    grants.delete(owner);
    grant.attach(guest);
  });
}
