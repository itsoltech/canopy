import { contextBridge, ipcRenderer } from "electron";

// Forwarded mouse moves let the owner reach the title bar even when the conversation ignores clicks.
type InputMode = "chat" | "bar" | "pass";

let mode: InputMode = "chat";

function input(next: InputMode) {
  if (next === mode) return;
  mode = next;
  ipcRenderer.send("canopy:conversation-input", mode);
}

function passClicksThrough(enabled: boolean) {
  if (!enabled) return input("chat");
  input(document.querySelector("[data-conversation-bar]:hover") ? "bar" : "pass");
}

window.addEventListener("mousemove", (event) => {
  if (mode === "chat" || !event.isTrusted) return;
  const bar = document.querySelector("[data-conversation-bar]");
  input(bar && event.clientY >= bar.getBoundingClientRect().bottom ? "pass" : "bar");
});

const controls: Window["canopyConversation"] = {
  openInMain: () => ipcRenderer.send("canopy:conversation-return"),
  ...((process.platform === "darwin" || process.platform === "win32") && { passClicksThrough }),
};

contextBridge.exposeInMainWorld("canopyConversation", controls);
