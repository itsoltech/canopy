import { dialog, MessageChannelMain, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DesktopStatus } from "@canopy/ui/desktop";
import type { DeckCommand, DeckReply } from "@canopy/ui/stream-deck";
import { startDeckServer } from "./stream-deck-server.ts";
import { windowContents } from "./window-message.ts";
import { isApplicationPage } from "./window-permissions.ts";

const supported = (process.platform === "darwin" || process.platform === "win32") && !process.env["CANOPY_USER_DATA"];

export class StreamDeck {
  readonly #preference: string;
  #stop: (() => void) | undefined;
  #busy = false;
  #closed = false;
  #status?: DesktopStatus;
  #owner?: BrowserWindow;
  #invalidated = false;

  constructor(
    private readonly directory: string,
    private readonly show: () => void,
    private readonly changed: () => void,
  ) {
    this.#preference = join(directory, "stream-deck.enabled");
  }

  start() {
    if (supported && existsSync(this.#preference)) void this.#toggle();
  }

  menu(): MenuItemConstructorOptions[] {
    if (!supported) return [];

    return [
      {
        label: "Enable Stream Deck",
        type: "checkbox",
        enabled: !this.#busy,
        checked: !!this.#stop,
        click: () => void this.#toggle(),
      },
    ];
  }

  async #toggle() {
    if (this.#busy || this.#closed) return;
    this.#busy = true;

    try {
      if (this.#stop) {
        this.#stop();
        this.#stop = undefined;
        unlinkSync(this.#preference);
      } else {
        const stop = await startDeckServer(this.directory, (command) => this.#request(command));

        if (this.#closed) return stop();

        try {
          writeFileSync(this.#preference, "1", { mode: 0o600 });
          this.#stop = stop;
        } catch (error) {
          stop();
          throw error;
        }
      }
    } catch {
      dialog.showErrorBox(
        "Stream Deck",
        "Canopy couldn’t save the Stream Deck connection setting. Check folder permissions and try again.",
      );
    } finally {
      this.#busy = false;

      if (!this.#closed) this.changed();
    }
  }

  track(owner: BrowserWindow) {
    this.#owner = owner;
    owner.webContents.on("did-navigate", () => {
      if (this.#owner === owner) this.#invalidated = false;
    });
  }

  statusChanged(next: DesktopStatus) {
    const last = this.#status;

    if (
      last &&
      (last.mode !== next.mode ||
        last.webUrl !== next.webUrl ||
        last.gatewayUrl !== next.gatewayUrl ||
        (next.needsPairing && !last.needsPairing))
    )
      this.invalidate();
    this.#status = next;
  }

  invalidate() {
    this.#invalidated = true;
  }

  close() {
    this.#closed = true;
    this.#stop?.();
  }

  #activeWindow() {
    const target = windowContents(this.#owner);

    if (
      !target ||
      this.#invalidated ||
      this.#closed ||
      !this.#stop ||
      this.#status?.phase !== "running" ||
      this.#status.needsPairing ||
      !isApplicationPage(target.getURL(), this.#status.webUrl)
    )
      return;

    return target;
  }

  async #request(command: DeckCommand): Promise<DeckReply> {
    if (this.#closed || !this.#stop) return null;

    if (command === "show") {
      this.show();

      return true;
    }

    const target = this.#activeWindow();

    if (!target) return null;
    const frame = target.mainFrame;
    const { port1, port2 } = new MessageChannelMain();

    // Only the chosen document receives the reply port. A reload or a mode change voids the reply.
    const result = await new Promise<DeckReply>((resolve) => {
      const timeout = setTimeout(() => finish(null), 2500);

      function finish(value: DeckReply) {
        clearTimeout(timeout);
        port1.close();
        resolve(value);
      }

      port1.once("message", (event) => finish(event.data));
      port1.start();

      try {
        frame.postMessage("canopy:stream-deck", command, [port2]);
      } catch {
        port2.close();
        finish(null);
      }
    });

    if (frame !== this.#activeWindow()?.mainFrame) return null;

    if (result === true && command !== "snapshot" && command !== "metrics") this.show();

    return result;
  }
}
