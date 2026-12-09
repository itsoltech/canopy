import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { WindowsThreadSecretStorage } from "./windows-thread-secret-storage.ts";

const WINDOWS = process.platform === "win32";

function initializePosixRoot(data: string, root: string): void {
  mkdirSync(data, { recursive: true, mode: 0o700 });

  if (existsSync(root)) {
    if (!lstatSync(root).isDirectory()) throw new Error("unsafe thread secrets directory");
    // A fresh process has no grants yet. The gateway re-delivers only unexpired values.
    rmSync(root, { recursive: true, force: true });
  }

  mkdirSync(root, { mode: 0o700 });
  chmodSync(root, 0o700);
}

function writePosixSecret(file: string, value: string): void {
  const partial = `${file}.${crypto.randomUUID()}.partial`;
  const fd = openSync(partial, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);

  try {
    try {
      writeFileSync(fd, value, "utf8");
    } finally {
      closeSync(fd);
    }

    renameSync(partial, file);
  } finally {
    rmSync(partial, { force: true });
  }
}

export class ThreadSecretDisk {
  readonly root: string;
  readonly #windows?: WindowsThreadSecretStorage;

  constructor(dataDir: string) {
    const data = resolve(dataDir);
    this.root = join(data, "thread-secrets");

    if (WINDOWS) {
      try {
        mkdirSync(data, { recursive: true });
        this.#windows = new WindowsThreadSecretStorage(data);
        this.root = this.#windows.root;
      } catch {
        // Disk deliveries require verified ACLs. The worker and in-memory leases can still run.
      }
    } else {
      initializePosixRoot(data, this.root);
    }
  }

  get available(): boolean {
    return !WINDOWS || this.#windows !== undefined;
  }

  ensureDirectory(dir: string): boolean {
    if (WINDOWS) {
      if (!this.#windows) return false;

      try {
        this.#windows.ensureThread(dir);
      } catch {
        // Avoid adding an unverified directory to the harness's allowed paths.
        return false;
      }
    } else {
      mkdirSync(dir, { recursive: true, mode: 0o700 });

      if (!lstatSync(dir).isDirectory()) throw new Error("unsafe thread secrets directory");
      chmodSync(dir, 0o700);
    }

    return true;
  }

  checkExistingDirectory(file: string): void {
    const dir = dirname(file);

    if (!WINDOWS && existsSync(dir)) this.ensureDirectory(dir);
  }

  hasFile(file: string): boolean {
    try {
      return WINDOWS ? (this.#windows?.hasFile(file) ?? false) : existsSync(file);
    } catch {
      return false;
    }
  }

  writeFile(file: string, value: string): void {
    if (WINDOWS) {
      if (!this.#windows) throw new Error("Windows secret storage is unavailable");
      this.#windows.writeFile(file, value);
    } else {
      this.ensureDirectory(dirname(file));
      writePosixSecret(file, value);
    }
  }

  readFile(file: string): string | undefined {
    try {
      if (WINDOWS) return this.#windows?.readFile(file);
      const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

      try {
        const stat = fstatSync(fd);

        if (stat.isFile() && stat.size <= 32768) return readFileSync(fd, "utf8");
      } finally {
        closeSync(fd);
      }
    } catch {
      // The secret may have been removed or replaced before it was read.
    }

    return undefined;
  }

  removeFile(file: string): void {
    if (WINDOWS) {
      if (!this.#windows) throw new Error("Windows secret storage is unavailable");
      this.#windows.removeFile(file);
    } else rmSync(file, { force: true });
  }

  removeThread(dir: string): void {
    if (WINDOWS) {
      try {
        this.#windows?.removeThread(dir);
      } catch {
        // File removal retries are attached to the entries.
      }
    } else rmSync(dir, { recursive: true, force: true });
  }

  close(): void {
    if (WINDOWS) {
      try {
        this.#windows?.close();
      } catch {
        // A subsequent worker retries the purge before admitting new disk deliveries.
      }
    } else {
      for (const name of readdirSync(this.root)) rmSync(join(this.root, name), { recursive: true, force: true });
    }
  }
}
