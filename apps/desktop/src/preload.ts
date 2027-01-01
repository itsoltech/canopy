import type { DeckCommand } from "@canopy/ui/stream-deck";
import { contextBridge, ipcRenderer } from "electron";
import { appIdentity, type AppChannel } from "@canopy/domain/release/identity";
import type {
  ActivityNotchDisplay,
  ActivityNotchPlacement,
  DesktopBridge,
  DesktopFileDownload,
  DesktopHtmlEvent,
  DesktopStatus,
  DesktopUpdateStatus,
  DesktopWindowState,
  QuitGuardState,
  QuitShortcut,
} from "@canopy/ui/desktop";
import { QuitFeedback } from "./quit-feedback.ts";
import { quitFallback } from "./quit-fallback.ts";
import { desktopVersionArgument } from "./startup-version.ts";
import { isDesktopRoute } from "@canopy/ui/desktop";
import { trackComposerContext } from "./composer-context-preload.ts";
import { pluginWidgetChannels, pluginWidgetsSupported } from "./plugin-widget-channels.ts";

declare const CANOPY_DESKTOP_CHANNEL: AppChannel | undefined;

const { assets } = appIdentity(typeof CANOPY_DESKTOP_CHANNEL === "undefined" ? "development" : CANOPY_DESKTOP_CHANNEL);

const startupVersion = process.argv
  .findLast((argument) => argument.startsWith(desktopVersionArgument))
  ?.slice(desktopVersionArgument.length)
  .trim();

const feedback = new QuitFeedback(
  quitFallback((phase) => ipcRenderer.send("canopy:quit-guard-delivered", phase, "shell")),
);

ipcRenderer.on("canopy:quit-guard", (_event, state: QuitGuardState) => feedback.receive(state));

trackComposerContext();

window.addEventListener("online", (event) => {
  if (event.isTrusted) void ipcRenderer.invoke("canopy:usage-ping-online").catch(() => {});
});

function subscribe<T>(channel: string, listener: (data: T) => void) {
  const receive = (_event: Electron.IpcRendererEvent, data: T) => listener(data);
  ipcRenderer.on(channel, receive);

  return () => ipcRenderer.removeListener(channel, receive);
}

const bridge: DesktopBridge = {
  usagePing: {
    enabled: () => ipcRenderer.invoke("canopy:usage-ping"),
    setEnabled: (enabled) => ipcRenderer.invoke("canopy:set-usage-ping", enabled),
  },
  gatewayMigration: {
    status: () => ipcRenderer.invoke("canopy:migration-status"),
    prepare: (input) => ipcRenderer.invoke("canopy:migration-prepare", input),
    activate: (approval, selectedPeerIds) =>
      ipcRenderer.invoke("canopy:migration-activate", { approval, selectedPeerIds }),
    recover: () => ipcRenderer.invoke("canopy:migration-recover"),
    abort: () => ipcRenderer.invoke("canopy:migration-abort"),
  },
  openConversationWindow: (path) => ipcRenderer.invoke("canopy:open-conversation-window", path),
  openPreviewWindow: (path) => ipcRenderer.invoke("canopy:open-preview-window", path),
  onFileDownload: (listener) => subscribe<DesktopFileDownload>("canopy:file-download", listener),
  cancelFileDownload: (id) => ipcRenderer.send("canopy:cancel-file-download", id),
  openAgentHtml: (specJson, title) => ipcRenderer.invoke("canopy:agent-html-open", specJson, title),
  mountAgentHtml: (input) => ipcRenderer.invoke("canopy:agent-html-mount", input),
  commandAgentHtml: (id, command) => ipcRenderer.invoke("canopy:agent-html-command", id, command),
  stopAgentHtml: (id) => ipcRenderer.invoke("canopy:agent-html-stop", id),
  onAgentHtml: (listener) => subscribe<DesktopHtmlEvent>("canopy:agent-html-event", listener),
  listFonts: () => ipcRenderer.invoke("canopy:fonts"),
  slicers: {
    list: () => ipcRenderer.invoke("canopy:slicers-list"),
    open: (id, filename, bytes) => ipcRenderer.invoke("canopy:slicers-open", id, filename, bytes),
  },
  history: {
    generation: () => ipcRenderer.invoke("canopy:history-generation"),
    read: (key) => ipcRenderer.invoke("canopy:history-read", key),
    write: (generation, key, bytes) => ipcRenderer.invoke("canopy:history-write", generation, key, bytes),
    remove: (key) => ipcRenderer.invoke("canopy:history-remove", key),
    reconcileBots: (generation, ids, histories) =>
      ipcRenderer.invoke("canopy:history-reconcile-bots", generation, ids, histories),
    clear: () => ipcRenderer.invoke("canopy:history-clear"),
  },
  platform: process.platform,
  showNotification: (notice) => ipcRenderer.invoke("canopy:notification", notice),
  setNotificationBadge: (count) => ipcRenderer.invoke("canopy:notification-badge", count),
  ...((process.platform === "darwin" || process.platform === "win32") && {
    onStreamDeck: (listener) => {
      const receive = (event: Electron.IpcRendererEvent, command: DeckCommand) => {
        const port = event.ports[0];

        if (!port) return;
        void Promise.resolve()
          .then(() => listener(command))
          .then((value) => port.postMessage(value))
          .catch(() => port.postMessage(null))
          .finally(() => port.close());
      };

      ipcRenderer.on("canopy:stream-deck", receive);

      return () => ipcRenderer.removeListener("canopy:stream-deck", receive);
    },
    setActivityNotch: (items) => ipcRenderer.invoke("canopy:activity-notch", items),
    activityNotchPlacement: () => ipcRenderer.invoke("canopy:activity-notch-placement"),
    setActivityNotchPlacement: (placement) => ipcRenderer.invoke("canopy:set-activity-notch-placement", placement),
    onActivityNotchPlacement: (listener) =>
      subscribe<ActivityNotchPlacement>("canopy:activity-notch-placement", listener),
    activityNotchDisplays: () => ipcRenderer.invoke("canopy:activity-notch-displays"),
    onActivityNotchDisplays: (listener) =>
      subscribe<ActivityNotchDisplay[]>("canopy:activity-notch-displays", listener),
  }),
  ...(pluginWidgetsSupported && {
    pluginWidgets: {
      setFrames: (frames) => ipcRenderer.invoke(pluginWidgetChannels.setFrames, frames),
      displays: () => ipcRenderer.invoke(pluginWidgetChannels.displays),
      onDisplays: (listener) => subscribe<ActivityNotchDisplay[]>(pluginWidgetChannels.displaysChanged, listener),
    },
  }),
  ...(process.platform === "darwin" && {
    notificationPermission: {
      status: () => ipcRenderer.invoke("canopy:notification-permission"),
      request: () => ipcRenderer.invoke("canopy:request-notification-permission"),
    },
  }),
  onNotificationClick: (listener) => subscribe<string>("canopy:notification-click", listener),
  onOpenRoute: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, path: string, keyboard?: boolean) => {
      if (isDesktopRoute(path)) listener(path, keyboard);
    };

    ipcRenderer.on("canopy:open-route", receive);

    return () => ipcRenderer.removeListener("canopy:open-route", receive);
  },
  readyForRoutes: () => ipcRenderer.invoke("canopy:routes-ready"),
  startupIcon: `${assets}/icon-192.png`,
  ...(startupVersion && { startupVersion }),
  startupAppearance: ipcRenderer.sendSync("canopy:appearance-startup"),
  setAppearance: (appearance) => ipcRenderer.invoke("canopy:appearance", appearance),
  windowState: () => ipcRenderer.invoke("canopy:window-state"),
  onWindowState: (listener) => subscribe<DesktopWindowState>("canopy:window-state", listener),
  windowControl: (control) => ipcRenderer.invoke("canopy:window-control", control),
  setWorkspaceBlocked: (blocked) => ipcRenderer.invoke("canopy:workspace-blocked", blocked),
  onWorkspaceClose: (listener) => subscribe<"close" | "quit">("canopy:workspace-close", listener),
  finishWorkspaceClose: (action) => ipcRenderer.invoke("canopy:workspace-finish-close", action),
  status: () => ipcRenderer.invoke("canopy:status"),
  configure: (configuration) => ipcRenderer.invoke("canopy:configure", configuration),
  openSettings: () => ipcRenderer.invoke("canopy:settings"),
  closeSettings: () => ipcRenderer.invoke("canopy:close-settings"),
  quitShortcut: () => ipcRenderer.invoke("canopy:quit-shortcut"),
  setQuitShortcut: (shortcut) => ipcRenderer.invoke("canopy:set-quit-shortcut", shortcut),
  onQuitShortcut: (listener) => subscribe<QuitShortcut>("canopy:quit-shortcut", listener),
  onQuitGuard: (listener, overlayVersion) =>
    feedback.subscribe((state) => {
      // Old overlays instruct "press again" after the 500 ms window has expired.
      // Hide those and keep the bundled feedback visible instead.
      const delivered = overlayVersion === 1 ? state : { ...state, phase: "cancel" as const, durationMs: 0 };
      listener(delivered);
      ipcRenderer.send("canopy:quit-guard-delivered", delivered.phase, "web");
    }, overlayVersion === 1),
  updates: () => ipcRenderer.invoke("canopy:updates"),
  appUpdateHistory: () => ipcRenderer.invoke("canopy:app-update-history"),
  releaseNotes: () => ipcRenderer.invoke("canopy:release-notes"),
  setUpdateChannel: (channel) => ipcRenderer.invoke("canopy:update-channel", channel),
  setUpdateCheckInterval: (minutes) => ipcRenderer.invoke("canopy:update-check-interval", minutes),
  checkForUpdates: () => ipcRenderer.invoke("canopy:update-check"),
  restartToUpdate: () => ipcRenderer.invoke("canopy:update-install"),
  onUpdates: (listener) => subscribe<DesktopUpdateStatus>("canopy:updates", listener),
  onStatus: (listener) => subscribe<DesktopStatus>("canopy:status", listener),
  onEnrollment: (listener) => subscribe("canopy:enrollment", listener),
  readyForEnrollment: () => ipcRenderer.invoke("canopy:enrollment-ready"),
  takeConnectorOAuth: () => ipcRenderer.invoke("canopy:connector-oauth"),
};

contextBridge.exposeInMainWorld("canopyDesktop", bridge);
