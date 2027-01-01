import { BrowserWindow, Menu, shell, type Tray } from "electron";
import type { DesktopStatus } from "@canopy/ui/desktop";
import type { DesktopUpdates } from "./updates.ts";
import type { QuitGuard } from "./quit-guard.ts";
import type { quitKeyEvent } from "./quit-key-event.ts";
import { windowViewMenu } from "./window-chrome.ts";
import { settingsMenu } from "./settings-menu.ts";

interface MenuOptions {
  deckItems: Electron.MenuItemConstructorOptions[];
  status: DesktopStatus;
  tray: Tray | undefined;
  productName: string;
  showMain: () => void;
  openSettings: () => void;
  openAppSettings: (keyboard: boolean) => void;
  updates: DesktopUpdates;
  quitGuard: QuitGuard;
  quitKey: ReturnType<typeof quitKeyEvent>;
  logsDirectory: string;
}

export function updateDesktopMenus(options: MenuOptions) {
  const {
    status,
    tray,
    productName,
    showMain,
    openSettings,
    openAppSettings,
    updates,
    quitGuard,
    quitKey,
    logsDirectory,
  } = options;

  const text =
    status.phase === "error"
      ? "Needs attention"
      : status.worker === "online"
        ? "Worker online"
        : status.phase === "starting"
          ? "Starting…"
          : "Worker offline";

  tray?.setToolTip(`${productName} · ${text}`);
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: `${productName} · ${text}`, enabled: false },
      { label: `Open ${productName}`, click: showMain },
      {
        label: `CLIs: ${
          Object.entries(status.clis)
            .filter(([, found]) => found)
            .map(([name]) => name)
            .join(", ") || "none found"
        }`,
        enabled: false,
      },
      ...settingsMenu(openAppSettings, openSettings),
      ...options.deckItems,
      updates.item(),
      { type: "separator" },
      { label: `Quit ${productName}`, click: () => updates.requestQuit("tray") },
    ]),
  );

  const quitItem: Electron.MenuItemConstructorOptions = {
    label: `Quit ${productName}`,
    accelerator: "CmdOrCtrl+Q",
    click: (_item, _target, event) => {
      if (event.triggeredByAccelerator) {
        const repeat = quitKey.isRepeat();

        if (!BrowserWindow.getFocusedWindow() && quitGuard.mode !== "immediately") showMain();
        quitGuard.accelerator(BrowserWindow.getFocusedWindow(), repeat);
      } else updates.requestQuit("menu");
    },
  };

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: productName,
      submenu: [
        ...(process.platform === "darwin"
          ? [{ role: "about" as const, label: `About ${productName}` }, { type: "separator" as const }]
          : []),
        ...settingsMenu(openAppSettings, openSettings),
        ...options.deckItems,
        updates.item(),
        { label: "Open logs folder", click: () => void shell.openPath(logsDirectory) },
        ...(process.platform === "darwin"
          ? [
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
            ]
          : []),
        { type: "separator" },
        quitItem,
      ],
    },
    { role: "editMenu" },
    windowViewMenu(),
    {
      role: "windowMenu",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        // Empty removes the Close role's default accelerator so Ctrl+W reaches workspace bindings.
        ...(process.platform === "darwin"
          ? [{ type: "separator" as const }, { role: "front" as const }]
          : [{ role: "close" as const, accelerator: "" }]),
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
