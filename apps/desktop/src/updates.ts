import { app, dialog, Notification, powerMonitor, shell, type MenuItemConstructorOptions } from "electron";
import { canShowNotifications } from "./notification-permission.ts";
import { appUpdateInstaller, checkAppUpdateInstall, createAppUpdater, launchWindowsAppUpdate } from "./app-updater.ts";
import { installAppUpdate, WindowsManualUpdateError, WindowsUpdateAdminError } from "./update-install.ts";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { desktopIdentity, type DesktopChannel } from "./identity.ts";
import { DesktopUpdateFeed } from "./update-feed.ts";
import { UpdateController } from "./update-controller.ts";
import { UpdateSettings } from "./update-settings.ts";
import { UpdateCheckSettings } from "./update-check-settings.ts";
import { UpdateCheckTimer, nextUpdateCheck } from "@canopy/domain/update-checks";
import type { Logs } from "./runtime/log.ts";
import { updateErrorCode, updateLogger } from "./update-diagnostics.ts";
import { valid } from "semver";
import { getAppCacheDir } from "electron-updater/out/AppAdapter.js";
import { pruneUpdateCache } from "./update-retention.ts";

declare const CANOPY_DESKTOP_REVISION: string | undefined;

export class DesktopUpdates {
  private controller?: UpdateController;
  private readonly timer = new UpdateCheckTimer();
  private checkSettings?: UpdateCheckSettings;
  private enabled = false;
  private get schedule() {
    return (this.checkSettings ??= new UpdateCheckSettings(app.getPath("userData")));
  }
  private readonly identity = desktopIdentity();
  private readonly feed = new DesktopUpdateFeed(
    () => app.getVersion(),
    undefined,
    typeof CANOPY_DESKTOP_REVISION === "undefined" ? undefined : CANOPY_DESKTOP_REVISION,
  );
  private updater = createAppUpdater();
  private stagedUpdater = this.updater;
  private cacheCleanup?: Promise<void>;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly sleep = () => {
    clearTimeout(this.wakeTimer);
    this.timer.stop();
  };
  private readonly wake = () => {
    clearTimeout(this.wakeTimer);
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = undefined;

      if (this.enabled)
        void this.control
          .resume()
          .finally(() => this.reschedule())
          .catch(() => {});
    }, 5000);
  };

  constructor(
    private readonly changed: () => void,
    private readonly logs: Logs,
  ) {}

  private installOnQuit: "local" | "remote" | undefined;
  get installing() {
    return !!this.installOnQuit;
  }
  private readonly log = (message: string) => {
    try {
      this.logs.write("desktop", `app update ${message}`);
    } catch {
      // A full disk must not prevent quitting or handling an update failure.
    }
  };
  readonly requestQuit = (source: "tray" | "menu" | "last-window" | "SIGTERM" | "SIGINT" | "updater") => {
    this.log(`quit requested source=${source}`);
    app.quit();
  };

  private get control() {
    if (!this.controller) {
      const settings = new UpdateSettings(app.getPath("userData"));
      this.updater.logger = updateLogger(this.log);
      this.controller = new UpdateController(this.updater, {
        version: app.getVersion(),
        buildChannel: this.identity.updateChannel,
        channel: settings.read(this.identity.updateChannel),
        recover: () => {
          this.updater = createAppUpdater(true);
          this.updater.logger = updateLogger(this.log);

          return this.updater;
        },
        save: (channel) => settings.write(channel),
        prepare: (channel, signal, refresh) => this.prepare(channel, signal, refresh),
        changed: this.changed,
        failed: (phase, error) => this.log(`attempt failed phase=${phase} code=${updateErrorCode(error)}`),
        checking: () => this.schedule.save(this.schedule.minutes, Date.now()),
        beforeInstall: () => checkAppUpdateInstall(this.stagedUpdater),
        downloaded: () => {
          this.stagedUpdater = this.updater;
          this.log(`ready target=${this.control.status().stagedVersion}`);
          void this.notifyUpdateReady();
        },
      });
    }

    return this.controller;
  }

  private async notifyUpdateReady() {
    if (!(await canShowNotifications())) return;

    const notice = new Notification({
      title: "Canopy",
      body: "An update is ready. Choose Restart to update in App updates or the application menu.",
    });

    notice.on("click", () => void this.restartIfReady().catch(() => this.log("could not restart for update")));
    notice.show();
  }
  status() {
    const state = this.control.status();

    return {
      ...state,
      checkIntervalMinutes: this.schedule.minutes,
      lastCheckedAt: this.schedule.lastChecked,
      ...(this.enabled &&
        this.schedule.minutes !== 0 && {
          nextCheckAt: state.retryAt ?? nextUpdateCheck(this.schedule.lastChecked, this.schedule.minutes, Date.now()),
        }),
    };
  }
  setCheckInterval(minutes: number) {
    this.schedule.save(minutes);
    this.control.setAutomaticUpdates(minutes !== 0);
    this.reschedule();
    this.changed();

    return this.status();
  }
  private reschedule() {
    this.timer.stop();

    if (this.enabled)
      this.timer.start(this.schedule.minutes, this.schedule.lastChecked, async () => {
        await this.control.checkAutomatically();
      });
  }
  async setChannel(channel: string) {
    await this.control.setChannel(channel);
    this.reschedule();
    this.changed();

    return this.status();
  }
  async check() {
    await this.control.check();
    this.reschedule();
    this.changed();

    return this.status();
  }
  async checkRemote() {
    await this.control.checkRemote();
    this.reschedule();
    this.changed();

    return this.status();
  }
  async restartIfReady() {
    const status = this.status();

    if (status.phase === "downloaded" && status.manualInstall) {
      await this.showManualUpdate(status.manualInstall === "administrator");

      return;
    }

    try {
      if (await this.prepareRestart()) this.restartPrepared("local");
    } catch (error) {
      if (error instanceof WindowsManualUpdateError) {
        await this.showManualUpdate(error instanceof WindowsUpdateAdminError);

        return;
      }

      dialog.showErrorBox(
        "Update needs attention",
        error instanceof Error ? error.message : "Could not prepare the app update. Retry on this computer.",
      );
    }
  }
  private async showManualUpdate(needsAdmin: boolean, launchFailed = false) {
    const installer = appUpdateInstaller(this.stagedUpdater);

    if (!installer || !existsSync(installer)) {
      this.control.installerMissing();
      dialog.showErrorBox("Installer is unavailable", "Check for updates to download the installer again.");

      return;
    }

    const { response } = await dialog.showMessageBox({
      type: "info",
      title: "Update manually",
      message: needsAdmin
        ? "This installation needs administrator approval."
        : launchFailed
          ? "Canopy could not start the installer."
          : "Canopy could not confirm the installation scope.",
      detail: needsAdmin
        ? "1. Choose Show installer to find the downloaded file.\n2. Close Canopy.\n3. Right-click the file and choose “Run as administrator”.\n4. After updating, open Canopy without administrator rights."
        : "1. Choose Show installer to find the downloaded file.\n2. Close Canopy.\n3. Open the file and follow the installer.\n4. Open Canopy after the update.",
      buttons: ["Cancel", "Show installer"],
      defaultId: 1,
      cancelId: 0,
      noLink: true,
    });

    if (response !== 1) return;

    if (installer === appUpdateInstaller(this.stagedUpdater) && existsSync(installer))
      shell.showItemInFolder(installer);
    else dialog.showErrorBox("Installer changed", "Open App updates to view the current installer.");
  }
  async prepareRestart() {
    return (await this.control.prepareInstall()) ? this.status() : undefined;
  }
  restartPrepared(source: "local" | "remote") {
    if (this.status().phase !== "downloaded" || this.status().changingChannel) return;
    this.installOnQuit = source;
    this.requestQuit("updater");
  }

  item(): MenuItemConstructorOptions {
    const state = this.status();

    return {
      label: state.stagedVersion
        ? state.phase === "downloaded" && state.manualInstall
          ? "Update manually"
          : "Restart to update"
        : state.message,
      enabled:
        (!!state.stagedVersion || !["disabled", "checking", "downloading"].includes(state.phase)) &&
        !state.changingChannel,
      click: () => (state.stagedVersion ? void this.restartIfReady() : void this.check()),
    };
  }

  async start() {
    if (!app.isPackaged) {
      this.control.enable("Updates are available in installed builds");

      return;
    }

    if (process.platform === "darwin") {
      // Only a Developer ID build can take updates: Squirrel accepts a new bundle only if it satisfies the running
      // app's designated requirement. Read the signer, not the bundle seal: a seal broken by older builds (their
      // worker replaced itself inside the bundle) must not block the update that replaces the whole bundle.
      const bundle = resolve(process.execPath, "../../..");

      // codesign --display reports to stderr.
      const { stderr: signature = "" } = spawnSync("codesign", ["--display", "--verbose=2", bundle], {
        encoding: "utf8",
      });

      if (
        !/^Authority=Developer ID Application: /m.test(signature) ||
        !/^TeamIdentifier=(?!not set)\w+/m.test(signature)
      ) {
        this.control.enable("Updates need a signed build");

        return;
      }
    } else if (process.platform === "linux" && !process.env["APPIMAGE"]) {
      this.control.enable("Update this installation with your package manager");

      return;
    }

    if ((process.platform === "darwin" || process.platform === "win32") && !process.env["CANOPY_USER_DATA"]) {
      this.cacheCleanup ??= pruneUpdateCache({
        platform: process.platform,
        version: app.getVersion(),
        cacheBase: getAppCacheDir(),
        userData: app.getPath("userData"),
      }).then(
        (bytes) => {
          if (bytes) this.log(`removed cached files bytes=${bytes}`);
        },
        () => this.log("skipped update cache cleanup"),
      );
    }

    this.control.enable();
    this.enabled = true;
    powerMonitor.on("suspend", this.sleep);
    powerMonitor.on("resume", this.wake);
    powerMonitor.on("unlock-screen", this.wake);
    this.control.setAutomaticUpdates(this.schedule.minutes !== 0);
    this.reschedule();
  }

  stop() {
    const state = this.controller?.status();

    if (state)
      this.log(
        `shutdown mode=${this.installing ? "install" : "quit"} phase=${state.phase} current=${state.version} target=${state.updateVersion ?? "none"} progress=${state.progress ?? "unknown"}`,
      );
    this.enabled = false;
    this.timer.stop();
    clearTimeout(this.wakeTimer);
    powerMonitor.removeListener("suspend", this.sleep);
    powerMonitor.removeListener("resume", this.wake);
    powerMonitor.removeListener("unlock-screen", this.wake);
  }
  install() {
    if (this.status().phase !== "downloaded") return;

    const windows = launchWindowsAppUpdate(this.stagedUpdater);

    if (windows) {
      void this.finishWindowsInstall(windows);

      return;
    }

    // Squirrel validates and stages the macOS ZIP after this call. Services have
    // already stopped; recover to the current version if that final step fails.
    const failed = (error?: Error) => {
      this.log(`install failed code=${updateErrorCode(error)}`);
      dialog.showErrorBox(
        "Update could not be installed",
        `${this.identity.productName} will restart using the current version. Retry the update from the application menu.`,
      );
      app.relaunch();
      app.quit();
    };

    this.stagedUpdater.once("error", failed);

    try {
      installAppUpdate(this.stagedUpdater);
    } catch (error) {
      this.stagedUpdater.removeListener("error", failed);
      failed(error instanceof Error ? error : undefined);
    }
  }

  private async finishWindowsInstall(launch: Promise<void>) {
    try {
      await launch;
    } catch (error) {
      this.log(`install failed code=${updateErrorCode(error instanceof Error ? error : undefined)}`);

      try {
        if (this.installOnQuit === "local") await this.showManualUpdate(error instanceof WindowsUpdateAdminError, true);
      } catch {
        this.log("could not show manual update instructions");
      } finally {
        app.relaunch();
        app.quit();
      }

      return;
    }

    app.quit();
  }

  private async prepare(channel: DesktopChannel, signal: AbortSignal, refresh: boolean) {
    const updater = this.updater;
    const result = await this.feed.resolve(channel, signal, refresh);
    // Every download, including recovery after a timeout, waits for the same startup pass.
    await this.cacheCleanup;
    signal.throwIfAborted();
    const { release, feed } = result;
    const version = release && valid(release.tag_name);

    if (!release || !version) return { releases: result.releases, publishing: result.publishing };
    updater.setFeedURL({
      provider: "generic",
      url: `https://github.com/itsoltech/canopy/releases/download/${encodeURIComponent(release.tag_name)}/`,
      channel: feed,
      useMultipleRangeRequest: false,
    });

    return { version, releases: result.releases, publishing: result.publishing };
  }
}
