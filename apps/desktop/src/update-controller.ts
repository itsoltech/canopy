import type { AppUpdater } from "electron-updater";
import type { AppUpdaterEvents } from "electron-updater/out/AppUpdater.js";
import type { DesktopUpdateStatus, DesktopReleaseNote } from "@canopy/ui/desktop";
import type { DesktopChannel } from "./identity.ts";
import { channelFeed, isDesktopChannel } from "./update-releases.ts";
import { gt } from "semver";
import { UpdateOperation, UpdateResumed, updateTimeouts } from "./update-operation.ts";
import type { CheckClock } from "@canopy/domain/update-checks";
import { systemCheckClock } from "@canopy/domain/update-checks";
import { ReleaseRateLimit } from "@canopy/domain/release/http";
import { UpdateInstallerMissingError, WindowsManualUpdateError, WindowsUpdateAdminError } from "./update-install.ts";

export type Updater = Pick<
  AppUpdater,
  | "channel"
  | "allowPrerelease"
  | "allowDowngrade"
  | "autoDownload"
  | "autoInstallOnAppQuit"
  | "checkForUpdates"
  | "downloadUpdate"
> & { on<K extends keyof AppUpdaterEvents>(event: K, listener: AppUpdaterEvents[K]): void };

interface Options {
  version: string;
  buildChannel: DesktopChannel;
  channel: DesktopChannel;
  recover(): Updater;
  clock?: CheckClock;
  timeouts?: typeof updateTimeouts;
  save(channel: DesktopChannel): void;
  prepare(
    channel: DesktopChannel,
    signal: AbortSignal,
    refresh: boolean,
  ): Promise<boolean | { version?: string; releases: DesktopReleaseNote[]; publishing: string | undefined }>;
  changed(): void;
  checking?(): void;
  downloaded(): void;
  failed?(phase: DesktopUpdateStatus["phase"], error?: Error): void;
  beforeInstall?(): void;
}

/** Owns serialized update checks, downloads and changes to the selected channel. */
export class UpdateController {
  private state: DesktopUpdateStatus;
  private enabled = false;
  private running = false;
  private automaticEnabled = true;
  private runningAutomatic = false;
  private operation?: Promise<DesktopUpdateStatus>;
  private channelOperation: Promise<DesktopUpdateStatus> | undefined;
  private attempt: UpdateOperation | undefined;
  private interrupted = false;
  private installing = false;
  private staged: DesktopUpdateStatus | undefined;
  private downloadedVersion: string | undefined;
  private cancelDownload: (() => void) | undefined;
  private cancelRetry: (() => void) | undefined;
  constructor(
    private updater: Updater,
    private readonly options: Options,
  ) {
    this.state = {
      version: options.version,
      buildChannel: options.buildChannel,
      channel: options.channel,
      phase: "disabled",
      message: "Updates are available in installed builds",
      changingChannel: false,
    };
    this.listen(updater);
  }
  private listen(updater: Updater) {
    const active = () => this.running && this.updater === updater && this.attempt?.active;
    // Check metadata before touching pending: the feed may still point at the staged version.
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    this.configure();
    updater.on("error", () => {
      // The promise owns failures; a late error from a retired updater cannot change the new attempt.
    });
    updater.on("download-progress", (progress) => {
      if (active()) {
        this.attempt?.progress(progress.transferred);
        this.publish({
          phase: "downloading",
          message: "Downloading update…",
          progress: Math.max(0, Math.min(100, progress.percent)),
        });
      }
    });
    updater.on("update-downloaded", (info) => {
      if (!active()) return;
      // executeDownload can still fail after this event. Commit only after its promise resolves.
      this.downloadedVersion = info.version;
    });
  }
  status(): DesktopUpdateStatus {
    return { ...this.state };
  }
  private publish(patch: Partial<DesktopUpdateStatus>) {
    this.state = { ...this.state, ...patch };
    this.options.changed();
  }
  private configure() {
    this.updater.channel = channelFeed(this.state.channel);
    this.updater.allowPrerelease = this.state.channel !== "stable";
    // electron-updater's channel setter itself enables downgrade. Always overwrite it.
    this.updater.allowDowngrade = false;
  }
  enable(reason?: string) {
    this.enabled = !reason;
    this.publish({ phase: reason ? "disabled" : "idle", message: reason ?? "Not checked yet" });
  }
  setChannel(raw: string): Promise<DesktopUpdateStatus> {
    if (!isDesktopChannel(raw)) return Promise.reject(new Error("Invalid update channel"));
    const previous = this.channelOperation;

    const next = (async () => {
      await previous?.catch(() => {});
      await this.operation;

      return this.switchChannel(raw);
    })();

    this.channelOperation = next;
    void next
      .finally(() => {
        if (this.channelOperation === next) this.channelOperation = undefined;
      })
      .catch(() => {});

    return next;
  }
  private async switchChannel(raw: DesktopChannel) {
    if (this.installing) return this.status();

    if (raw === this.state.channel) return this.status();
    this.publish({ changingChannel: true });

    try {
      this.options.save(raw);
      this.staged = undefined;
      this.publish({
        channel: raw,
        phase: this.enabled ? "idle" : "disabled",
        updateVersion: undefined,
        stagedVersion: undefined,
        manualInstall: undefined,
        error: undefined,
        progress: undefined,
        releases: undefined,
        publishing: undefined,
        message: this.enabled ? "Update channel changed" : this.state.message,
      });
      this.configure();
      await this.runCheck();
    } finally {
      this.publish({ changingChannel: false });
    }

    return this.status();
  }
  check() {
    return this.channelOperation ?? this.runCheck();
  }
  setAutomaticUpdates(enabled: boolean): void {
    this.automaticEnabled = enabled;

    if (!enabled) {
      this.cancelRetry?.();
      this.cancelRetry = undefined;
    }

    if (!enabled && this.runningAutomatic) {
      this.updater.autoDownload = false;
      this.cancelDownload?.();
    }
  }
  checkAutomatically() {
    return this.automaticEnabled && !this.channelOperation ? this.runCheck(true) : Promise.resolve(this.status());
  }
  checkRemote() {
    return this.check();
  }
  resume() {
    this.attempt?.recover();

    if (!this.running && this.interrupted && this.automaticEnabled) return this.checkAutomatically();

    return this.running && this.operation ? this.operation : Promise.resolve(this.status());
  }
  installerMissing(error = new UpdateInstallerMissingError()) {
    if (this.state.phase !== "downloaded") return;
    this.staged = undefined;
    this.publish({
      phase: "error",
      message: error.message,
      error: error.message,
      stagedVersion: undefined,
      manualInstall: undefined,
      progress: undefined,
    });
  }
  async prepareInstall() {
    if (!this.state.stagedVersion || this.state.changingChannel || this.installing) return false;
    this.installing = true;
    await this.operation;

    if (this.state.phase === "downloaded" && this.state.stagedVersion) {
      try {
        this.options.beforeInstall?.();

        return true;
      } catch (error) {
        this.installing = false;

        if (error instanceof UpdateInstallerMissingError) this.installerMissing(error);
        else {
          const manualInstall =
            error instanceof WindowsUpdateAdminError
              ? "administrator"
              : error instanceof WindowsManualUpdateError
                ? "unconfirmed"
                : undefined;

          const message =
            error instanceof Error ? error.message : "Could not prepare the app update. Retry on this computer.";

          if (this.staged) this.staged = { ...this.staged, manualInstall, error: message };
          this.publish({ manualInstall, error: message });
        }

        throw error;
      }
    }

    this.installing = false;

    return false;
  }
  private runCheck(automatic = false): Promise<DesktopUpdateStatus> {
    if (this.running && this.operation) return this.operation;

    if (!this.enabled || this.installing) return Promise.resolve(this.status());

    if ((this.state.retryAt ?? 0) > (this.options.clock ?? systemCheckClock).now())
      return Promise.resolve(this.status());
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    const operation = Promise.withResolvers<DesktopUpdateStatus>();
    this.operation = operation.promise;
    void this.performCheck(automatic).then(operation.resolve, operation.reject);

    return this.operation;
  }
  private settle(message = "Up to date", error?: string) {
    this.publish(
      this.staged
        ? {
            phase: "downloaded",
            message: this.staged.message,
            updateVersion: this.staged.updateVersion,
            stagedVersion: this.staged.stagedVersion,
            manualInstall: this.staged.manualInstall,
            progress: 100,
            releases: this.staged.releases,
            error: error ?? (this.staged.manualInstall ? this.staged.error : undefined),
          }
        : { phase: error ? "error" : "idle", message: error ?? message, error, progress: undefined },
    );
  }
  private async performCheck(automatic: boolean) {
    this.running = true;
    this.interrupted = false;
    this.runningAutomatic = automatic;

    try {
      for (;;) {
        const attempt = new UpdateOperation(this.options.clock, this.options.timeouts);
        this.attempt = attempt;

        try {
          await this.performAttempt(automatic, attempt);
          break;
        } catch (error) {
          if (error instanceof ReleaseRateLimit) {
            this.settle(error.message);
            this.publish({ retryAt: error.retryAt, publishing: error.message });

            if (this.automaticEnabled) {
              const clock = this.options.clock ?? systemCheckClock;
              this.cancelRetry = clock.schedule(
                () => {
                  this.cancelRetry = undefined;
                  void this.checkAutomatically();
                },
                Math.max(0, error.retryAt - clock.now()),
              );
            }

            break;
          }

          if (attempt.signal.aborted) {
            this.interrupted = true;
            this.updater.allowDowngrade = false;
            this.updater = this.options.recover();
            this.listen(this.updater);
          }

          if (error instanceof UpdateResumed) {
            this.interrupted = false;

            if (!automatic || this.automaticEnabled) continue;
            this.settle("Automatic checks and downloads are off");
            break;
          }

          const phase = this.state.phase;
          const failure = error instanceof Error ? error : undefined;
          let message = "Update failed. Check again to retry.";

          if (attempt.signal.aborted && failure) message = failure.message;
          else if (phase === "downloading" && failure && "code" in failure && failure.code === "ENOSPC")
            message =
              "Canopy could not write the update. Check available space where Canopy stores updates, then retry.";
          this.options.failed?.(phase, failure);
          this.settle("", message);
          break;
        } finally {
          attempt.close();

          if (this.cancelDownload) attempt.signal.removeEventListener("abort", this.cancelDownload);
          this.cancelDownload = undefined;
        }
      }
    } catch (error) {
      this.options.failed?.(this.state.phase, error instanceof Error ? error : undefined);
      this.settle("", "Update failed. Check again to retry.");
    } finally {
      this.updater.allowDowngrade = false;
      this.running = false;
      this.runningAutomatic = false;
      this.cancelDownload = undefined;
      this.attempt = undefined;
      this.options.changed();
    }

    return this.status();
  }
  private async performAttempt(automatic: boolean, attempt: UpdateOperation) {
    const updater = this.updater;
    this.downloadedVersion = undefined;
    this.publish({
      phase: "checking",
      message: "Checking for updates…",
      progress: undefined,
      updateVersion: this.staged?.updateVersion,
      error: undefined,
      releases: undefined,
      publishing: undefined,
      retryAt: undefined,
    });
    this.configure();

    this.options.checking?.();

    const prepared = await attempt.wait("prepare", () =>
      this.options.prepare(this.state.channel, attempt.signal, !automatic),
    );

    if (automatic && !this.automaticEnabled) {
      this.settle("Automatic checks and downloads are off");

      return;
    }

    const version = prepared === true || prepared === false ? undefined : prepared.version;

    if (prepared !== true && prepared !== false)
      this.publish({ releases: prepared.releases, publishing: prepared.publishing });

    if (prepared !== true && !version) {
      this.settle(this.state.publishing);

      return;
    }

    // Only a release verified by the resolver may cross to a lower-numbered channel.
    updater.allowDowngrade = !!version && gt(this.state.version, version);

    const result = await attempt.wait("check", () =>
      updater.checkForUpdates().then((result) => {
        if (attempt.signal.aborted) result?.cancellationToken?.cancel();

        return result;
      }),
    );

    this.cancelDownload = () => result?.cancellationToken?.cancel();
    attempt.signal.addEventListener("abort", this.cancelDownload, { once: true });

    if (version && result && result.updateInfo.version !== version) {
      this.cancelDownload();
      throw new Error("Feed version differs from the verified release");
    }

    if (automatic && !this.automaticEnabled) this.cancelDownload();

    if (
      result?.isUpdateAvailable &&
      (!automatic || this.automaticEnabled) &&
      (!this.staged?.updateVersion || gt(result.updateInfo.version, this.staged.updateVersion))
    ) {
      this.publish({
        phase: "downloading",
        message: "Downloading update…",
        progress: 0,
        updateVersion: result.updateInfo.version,
      });
      await attempt.wait("download", () => updater.downloadUpdate(result.cancellationToken));

      if (this.downloadedVersion === result.updateInfo.version) {
        this.publish({
          phase: "downloaded",
          message: "An update is ready to install",
          updateVersion: this.downloadedVersion,
          stagedVersion: this.downloadedVersion,
          manualInstall: undefined,
          error: undefined,
          progress: 100,
        });
        this.staged = this.status();
        this.options.downloaded();
      }
    }

    if (["checking", "downloading"].includes(this.state.phase)) this.settle();
  }
}
