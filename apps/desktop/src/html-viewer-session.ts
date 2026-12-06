import { protocol, session } from "electron";

export const htmlViewerScheme = "canopy-agent-html";

export function registerHtmlViewerScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: htmlViewerScheme, privileges: { standard: true, secure: true } }]);
}

interface ViewerDocument {
  url: string;
  html: string;
  contentsId?: number;
}

/** The viewer protocol exists only in this in-memory session. */
export function viewerSession(document: () => ViewerDocument, partition = htmlViewerScheme) {
  const isolated = session.fromPartition(partition, { cache: false });
  const configured = isolated.setProxy({ proxyRules: "127.0.0.1:9", proxyBypassRules: "<-loopback>" });

  isolated.protocol.handle(htmlViewerScheme, (request) => {
    const current = document();
    const allowed = request.method === "GET" && request.url === current.url;

    return new Response(allowed ? current.html : "", {
      status: allowed ? 200 : 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-DNS-Prefetch-Control": "off",
        "Cache-Control": "no-store",
      },
    });
  });
  isolated.webRequest.onBeforeRequest(({ url, resourceType, method, webContentsId }, done) => {
    const current = document();

    const shell =
      resourceType === "mainFrame" &&
      method === "GET" &&
      url === current.url &&
      (current.contentsId === undefined || current.contentsId === webContentsId);

    const frame = resourceType === "subFrame" && (url === "about:srcdoc" || url === "about:blank");
    const resource = resourceType !== "mainFrame" && resourceType !== "subFrame" && /^(data:|blob:)/.test(url);

    done({ cancel: !shell && !frame && !resource });
  });
  isolated.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.setDevicePermissionHandler(() => false);
  isolated.on("will-download", (download) => download.preventDefault());

  return { isolated, configured };
}
