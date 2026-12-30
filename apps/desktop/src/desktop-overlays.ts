import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import type { DesktopStatus } from "@canopy/ui/desktop";
import { StreamDeck } from "./stream-deck.ts";
import { ActivityNotch } from "./activity-notch.ts";
import { activityNotchPlacementFile } from "./activity-notch-placement.ts";
import { pluginWidgetsSupported } from "./plugin-widget-channels.ts";
import { PluginWidgets } from "./plugin-widgets.ts";

export class DesktopOverlays {
  readonly deck: StreamDeck;
  readonly #activity: ActivityNotch;
  readonly #widgets = pluginWidgetsSupported ? new PluginWidgets() : undefined;

  constructor(openRoute: (path: string) => void, directory: string, show: () => void, changed: () => void) {
    this.deck = new StreamDeck(directory, show, changed);
    this.#activity = new ActivityNotch(openRoute, activityNotchPlacementFile(directory));
  }

  register(authorize: (event: IpcMainInvokeEvent) => void) {
    this.deck.start();
    this.#activity.register(authorize);
    this.#widgets?.register(authorize);
  }

  track(owner: BrowserWindow) {
    this.deck.track(owner);
    this.#activity.track(owner);
    this.#widgets?.track(owner.webContents);
  }

  statusChanged(status: DesktopStatus) {
    this.deck.statusChanged(status);
    this.#activity.statusChanged(status);
    this.#widgets?.statusChanged(status);
  }

  invalidate() {
    this.deck.invalidate();
    this.#activity.invalidate();
    this.#widgets?.invalidate();
  }

  clear() {
    this.deck.close();
    this.#activity.clear();
    this.#widgets?.invalidate();
  }
}
