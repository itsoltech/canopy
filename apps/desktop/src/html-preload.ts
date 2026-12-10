import { contextBridge, ipcRenderer } from "electron";

// Only the trusted viewer document receives the narrow string bridge. The opaque agent frame uses a MessagePort.
if (process.isMainFrame && location.protocol === "canopy-agent-html:" && location.hostname === "viewer") {
  contextBridge.exposeInMainWorld("ReactNativeWebView", {
    postMessage: (message: string) => ipcRenderer.send("canopy:agent-html-message", message),
  });

  ipcRenderer.on("canopy:agent-html-host", (_event, envelope: string) => {
    window.dispatchEvent(new MessageEvent("message", { data: envelope }));
  });
}
