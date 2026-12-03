import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  type BigIntStats,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { hostBootId, tryExclusiveLock } from "./posix-lock.ts";
import { legacyWitnessBoot } from "./binary-staging.ts";

function lockBusy(message = "Another binary update is in progress") {
  return Object.assign(new Error(message), { code: "EEXIST" });
}

function stillOwnsPath(path: string, owner: BigIntStats) {
  const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });

  return entry?.ino === owner.ino && entry.dev === owner.dev;
}

/** A hard link pins the exact anonymous inode across boots, even if its pathname or a PID gets reused. */
function retireLegacyMarker(path: string, owner: BigIntStats) {
  if (!owner.isFile() || owner.size !== 0n) throw lockBusy("Unrecognized binary update lock");
  const bootId = hostBootId();
  const directory = dirname(path);
  const prefix = basename(path) + ".";
  let witnessed = false;

  for (const name of readdirSync(directory)) {
    if (!name.startsWith(prefix)) continue;
    const observed = legacyWitnessBoot(name.slice(prefix.length));

    if (!observed || !stillOwnsPath(join(directory, name), owner)) continue;

    if (observed !== bootId) {
      // Only a new updater can retire this witnessed inode, and we hold its flock.
      if (stillOwnsPath(path, owner)) unlinkSync(path);

      return;
    }

    witnessed = true;
  }

  // The old O_EXCL writer may still be alive. Leave its marker and its contents alone.
  if (!witnessed) linkSync(path, `${path}.${crypto.randomUUID()}.${bootId}`);

  const dir = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY);

  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }

  throw lockBusy("An older updater may hold the update lock. Retry after it finishes or reboot the host.");
}

function lockDirectory(path: string): Disposable | undefined {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }

  const entry = lstatSync(path, { throwIfNoEntry: false });

  if (!entry) throw lockBusy();

  if (!entry.isDirectory() && !entry.isFile()) throw lockBusy("Unrecognized binary update lock");

  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    const owner = fstatSync(fd, { bigint: true });

    if (!tryExclusiveLock(fd) || !stillOwnsPath(path, owner)) throw lockBusy();

    if (owner.isDirectory()) {
      return {
        [Symbol.dispose]() {
          try {
            // Unpublish under flock. A contender that opened this inode earlier must recheck the name.
            if (stillOwnsPath(path, owner)) rmdirSync(path);
          } finally {
            closeSync(fd);
          }
        },
      };
    }

    retireLegacyMarker(path, owner);
  } catch (error) {
    closeSync(fd);
    throw error;
  }

  closeSync(fd);

  return undefined;
}

export function acquireBinaryUpdateLock(binaryPath: string): Disposable {
  for (;;) {
    const lock = lockDirectory(`${binaryPath}.update.lock`);

    if (lock) return lock;
    // The pre-reboot legacy marker was retired. Compete for the name again, including against older O_EXCL writers.
  }
}
