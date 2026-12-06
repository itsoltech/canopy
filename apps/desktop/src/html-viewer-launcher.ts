import { app, ipcMain, nativeTheme, type IpcMainInvokeEvent, type WebContents } from "electron";
import { Schema, Result } from "effect";
import { visualTheme } from "@canopy/domain/visuals";
import { InlineHtmlGuest } from "./html-guest.ts";
import {
  ViewerInput,
  ViewerStart,
  ViewerCommand,
  ViewerId,
  ViewerRequest,
  ViewerResponse,
} from "./html-viewer-input.ts";
import { spawnViewer } from "./html-viewer-child.ts";
import { windowAppearance } from "./window-appearance.ts";

function currentTheme() {
  const appearance = windowAppearance();

  const mode =
    appearance.scheme === "dark" || (appearance.scheme === "system" && nativeTheme.shouldUseDarkColors)
      ? "dark"
      : "light";

  return visualTheme(appearance[mode], mode);
}

class StandaloneViewer {
  private readonly process = spawnViewer();
  readonly cleaned = this.process.cleaned;

  stop() {
    this.process.child.kill("SIGKILL");
  }

  open(input: typeof ViewerRequest.Type) {
    const { child } = this.process;

    return new Promise<void>((resolve, reject) => {
      const fail = () => {
        clearTimeout(timeout);
        reject(new Error("Couldn't open this visual."));
      };

      const timeout = setTimeout(fail, 15000);
      child.once("error", fail);
      child.once("exit", fail);
      child.on("message", (raw) => {
        const decoded = Schema.decodeUnknownResult(ViewerResponse)(raw);

        if (Result.isFailure(decoded)) return;

        switch (decoded.success.type) {
          case "ready":
            child.send(input, (error) => {
              if (error) fail();
            });
            break;
          case "opened":
            clearTimeout(timeout);
            resolve();
            break;
          case "error":
            fail();
            break;
        }
      });
    });
  }
}

export function registerHtmlViewer(authorize: (event: IpcMainInvokeEvent) => void) {
  let active: { viewer: InlineHtmlGuest | StandaloneViewer; stop: () => void } | undefined;
  const profiles = new Set<Promise<void>>();

  const authorized = (event: IpcMainInvokeEvent) => {
    authorize(event);

    if (event.senderFrame !== event.sender.mainFrame) throw new Error("Untrusted desktop request");
  };

  function replace() {
    if (active?.viewer instanceof InlineHtmlGuest && !active.viewer.owner.isDestroyed()) {
      active.viewer.owner.send("canopy:agent-html-event", { type: "replaced", id: active.viewer.id });
    }

    active?.stop();
  }

  function track(owner: WebContents, viewer: InlineHtmlGuest | StandaloneViewer) {
    const navigation = (_event: Electron.Event, _url: string, _inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame) stop();
    };

    const stop = () => {
      if (active?.viewer !== viewer) return;
      active = undefined;
      owner.removeListener("did-start-navigation", navigation);
      owner.removeListener("destroyed", stop);
      owner.removeListener("render-process-gone", stop);
      viewer.stop();
    };

    active = { viewer, stop };
    owner.on("did-start-navigation", navigation);
    owner.once("destroyed", stop);
    owner.once("render-process-gone", stop);

    return stop;
  }

  function ownedGuest(event: IpcMainInvokeEvent, id: string) {
    authorized(event);
    const key = Schema.decodeUnknownSync(ViewerId)(id);
    const guest = active?.viewer;

    if (guest instanceof InlineHtmlGuest && guest.owner === event.sender && guest.id === key) return guest;

    return undefined;
  }

  app.on("before-quit", () => active?.stop());
  app.on("will-quit", (event) => {
    if (!profiles.size) return;
    event.preventDefault();
    active?.stop();
    void Promise.all(profiles).finally(() => setImmediate(() => app.quit()));
  });

  ipcMain.handle("canopy:agent-html-open", async (event, specJson: string, title: string) => {
    authorized(event);
    const input = Schema.decodeUnknownSync(ViewerInput)({ specJson, title });
    replace();
    const next = new StandaloneViewer();
    const stop = track(event.sender, next);
    profiles.add(next.cleaned);
    void next.cleaned.then(() => {
      profiles.delete(next.cleaned);
      stop();
    });

    try {
      await next.open({ ...input, theme: currentTheme() });
    } catch (error) {
      stop();
      throw error;
    }
  });

  ipcMain.handle("canopy:agent-html-mount", async (event, raw: typeof ViewerStart.Type) => {
    authorized(event);
    const input = Schema.decodeUnknownSync(ViewerStart)(raw);
    replace();
    const next = new InlineHtmlGuest(event.sender, input.id);
    const stop = track(event.sender, next);

    try {
      return await next.start(input.specJson, input.title, input.theme ?? currentTheme());
    } catch (error) {
      stop();
      throw error;
    }
  });

  ipcMain.handle("canopy:agent-html-command", (event, id: string, raw: typeof ViewerCommand.Type) => {
    ownedGuest(event, id)?.command(Schema.decodeUnknownSync(ViewerCommand)(raw));
  });
  ipcMain.handle("canopy:agent-html-stop", (event, id: string) => {
    if (ownedGuest(event, id)) active?.stop();
  });
}
