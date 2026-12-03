import { Match } from "effect";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { progressKey, workerEntry, writeProgress } from "./asset.ts";

function nativeCache() {
  const env = process.env;

  if (env["CANOPY_NATIVE_DIR"]) return env["CANOPY_NATIVE_DIR"];
  const home = homedir();

  const base = Match.value(process.platform).pipe(
    Match.when("win32", () => env["LOCALAPPDATA"] || join(home, "AppData", "Local")),
    Match.when("darwin", () => join(home, "Library", "Caches")),
    Match.orElse(() => env["XDG_CACHE_HOME"] || join(home, ".cache")),
  );

  return join(base, "canopy", "native");
}

let prepared: Promise<string> | undefined;

async function publish(signal: AbortSignal) {
  const root = resolve(nativeCache(), "sqlite-read", process.platform + "-" + process.arch);
  const target = join(root, progressKey());

  const name = Match.value(process.platform).pipe(
    Match.when("win32", () => "read-progress.dll"),
    Match.when("darwin", () => "read-progress.dylib"),
    Match.orElse(() => "read-progress.so"),
  );

  const file = join(target, name);

  if (existsSync(file)) return file;
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(root, "build-"));

  try {
    await writeProgress(staging, signal);
    signal.throwIfAborted();
    const complete = join(staging, "complete");
    mkdirSync(complete, { mode: 0o700 });
    renameSync(join(staging, name), join(complete, name));

    try {
      renameSync(complete, target);
    } catch (error) {
      if (!existsSync(file)) throw error;
    }

    return file;
  } finally {
    try {
      rmSync(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 20 });
    } catch (error) {
      console.warn("Could not remove SQLite extension staging directory.", String(error));
    }
  }
}

export function prepareReadExtension(signal: AbortSignal) {
  return (prepared ??= publish(signal).catch((error) => {
    prepared = undefined;
    throw error;
  }));
}

export async function readWorkerResources(signal: AbortSignal) {
  const library = await prepareReadExtension(signal);
  signal.throwIfAborted();

  return { library, entry: workerEntry() };
}
