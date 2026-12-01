import {
  awaitsStartup,
  readUpdateRecord,
  releaseAsset,
  stageBinaryUpdate,
  type ReleaseManifest,
  type ReleaseSource,
} from "@canopy/updater";
import { GatewayReleaseMirror, type UpdateCache } from "./cache.ts";
import type { WorkerUpdateRow } from "./persistence.ts";
import type { GatewayUpdatesOptions } from "./options.ts";
import type { GatewayUpdateWait } from "./gateway-wait.ts";

export async function installGatewayRelease({
  options,
  wait,
  stopping,
  force,
  drain,
  cache,
  manifest,
  source,
  currentVersion,
  allowDowngrade,
  state,
  onDownloadProgress,
}: {
  options: GatewayUpdatesOptions;
  wait: GatewayUpdateWait;
  stopping: AbortSignal;
  force: boolean;
  drain(value: boolean): void;
  cache: UpdateCache;
  manifest: ReleaseManifest;
  source: ReleaseSource;
  currentVersion: string;
  allowDowngrade: boolean;
  state(phase: string, reason: string): void;
  onDownloadProgress(percent: number): void;
}) {
  const binaryPath = options.binaryPath ?? process.execPath;
  const release = cache.retain(manifest.version);
  let applying = false;
  let staged = false;

  try {
    await wait.run(
      {
        idle: () => options.idle?.() ?? true,
        drain,
        force,
        waiting: async () => {
          options.log?.("gateway update: waiting for active turns to finish");
        },
        apply: async () => {
          if (options.relocating?.()) throw new Error("Gateway maintenance is in progress");
          applying = true;
          state("downloading", "Downloading and verifying the gateway release");
          await stageGatewayRelease({
            cache,
            manifest,
            source,
            workers: await options.persistence.workers(),
            binaryPath,
            sqlite: options.sqlite === true,
            currentVersion,
            allowDowngrade,
            onDownloadProgress,
          });
          staged = true;
          state("restarting", "Restarting gateway; this page will reconnect");
          await options.departure?.("restarting", manifest.version);
          await Bun.sleep(500);
          await options.restart!();
        },
      },
      stopping,
    );
  } finally {
    if (!applying || (!staged && !(await gatewayUpdateMayBeStaged(binaryPath, manifest.version)))) release();
  }
}

/** A failed fsync or restart can still leave a swapped executable awaiting confirmation. */
export async function gatewayUpdateMayBeStaged(binaryPath: string, version: string): Promise<boolean> {
  try {
    const record = await readUpdateRecord(binaryPath);

    return awaitsStartup(record) && record.version === version;
  } catch {
    // An unreadable record cannot prove that the selected release is safe to evict.
    return true;
  }
}

/** Preserve known worker platforms before the gateway swaps to a release that upstream may expire. */
export async function stageGatewayRelease(options: {
  cache: UpdateCache;
  manifest: ReleaseManifest;
  source: ReleaseSource;
  workers: WorkerUpdateRow[];
  binaryPath: string;
  currentVersion: string;
  sqlite: boolean;
  allowDowngrade: boolean;
  onDownloadProgress: (percent: number) => void;
}): Promise<void> {
  const { manifest, source } = options;
  const mirror = new GatewayReleaseMirror(options.cache, manifest.version, source);
  await mirror.remember(manifest);

  const platforms = new Map(
    options.workers.filter((w) => w.status.installKind === "binary").map((w) => [`${w.os}/${w.arch}`, w]),
  );

  for (const worker of platforms.values()) {
    if (manifest.assets.some((a) => a.app === "worker" && a.os === worker.os && a.arch === worker.arch))
      await mirror.artifact(worker.os, worker.arch);
  }

  await stageBinaryUpdate({
    binaryPath: options.binaryPath,
    currentVersion: options.currentVersion,
    version: manifest.version,
    commit: manifest.commit,
    commandId: crypto.randomUUID(),
    ...(options.sqlite && { previousGatewayDatabase: "sqlite" }),
    asset: releaseAsset(manifest, "gateway", process.platform === "win32" ? "windows" : process.platform, process.arch),
    source,
    allowDowngrade: options.allowDowngrade,
    onDownloadProgress: options.onDownloadProgress,
  });
}
