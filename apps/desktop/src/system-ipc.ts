import { app, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { join } from "node:path";
import type { DesktopStatus } from "@canopy/ui/desktop";
import { isApplicationPage } from "./window-permissions.ts";
import { registerFontsIpc } from "./fonts-ipc.ts";
import { expireSlicerProjects, openSlicerProject } from "./slicer-projects.ts";
import { listSlicers } from "./slicers.ts";

export function registerSystemIpc(
  authorize: (event: IpcMainInvokeEvent) => void,
  mainContents: () => WebContents | undefined,
  currentStatus: () => DesktopStatus,
) {
  registerFontsIpc(authorize, () => currentStatus().webUrl);

  const root = join(app.getPath("userData"), "slicer-projects");
  void expireSlicerProjects(root);
  setInterval(() => void expireSlicerProjects(root), 60 * 60 * 1000).unref();

  function check(event: IpcMainInvokeEvent) {
    authorize(event);
    const { phase, webUrl, needsPairing } = currentStatus();
    const url = event.senderFrame?.url;

    if (
      event.sender !== mainContents() ||
      phase !== "running" ||
      needsPairing ||
      !webUrl ||
      !url?.startsWith(`${webUrl}/`) ||
      !isApplicationPage(url, webUrl)
    )
      throw new Error("Slicers are unavailable");
  }

  ipcMain.handle("canopy:slicers-list", (event) => {
    check(event);

    return listSlicers();
  });
  ipcMain.handle("canopy:slicers-open", (event, id: string, filename: string, bytes: Uint8Array) =>
    openSlicerProject(root, id, filename, bytes, () => check(event)),
  );
}
