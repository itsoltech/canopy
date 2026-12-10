import { ptr } from "bun:ffi";
import { lstatSync, realpathSync } from "node:fs";
import { win32 } from "node:path";
import { WindowsThreadSecretAcl } from "./windows-thread-secret-acl.ts";
import {
  checkedAttributes,
  createFile,
  DELETE,
  deleteHandle,
  DIRECTORY,
  extendedPath,
  FILE_LIST_DIRECTORY,
  FILE_READ_ATTRIBUTES,
  GENERIC_READ,
  kernel,
  openExisting,
  purgeDirectoryContents,
  READ_CONTROL,
  regularFileSize,
  renameHandle,
  requireDirectory,
  requireLocalAcls,
  unsafeStorage,
  wide,
} from "./windows-thread-secret-native.ts";

function exists(path: string): boolean {
  return lstatSync(extendedPath(path), { throwIfNoEntry: false }) !== undefined;
}

function readValue(handle: bigint, size: number): string {
  if (!size) return "";
  const bytes = Buffer.alloc(size);
  const count = Buffer.alloc(4);

  if (!kernel().ReadFile(handle, ptr(bytes), size, ptr(count), null) || count.readUInt32LE(0) !== size)
    throw unsafeStorage();

  return bytes.toString("utf8");
}

function writeValue(handle: bigint, value: string): void {
  const bytes = Buffer.from(value, "utf8");

  if (!bytes.length) return;
  const count = Buffer.alloc(4);

  if (!kernel().WriteFile(handle, ptr(bytes), bytes.length, ptr(count), null) || count.readUInt32LE(0) !== bytes.length)
    throw unsafeStorage();
}

/** All secret material stays behind a protected DACL, including partial files before publication. */
export class WindowsThreadSecretStorage {
  readonly root: string;
  readonly #acl: WindowsThreadSecretAcl;
  readonly #pins: bigint[];

  constructor(dataDir: string) {
    // All supported Bun Windows workers use 64-bit Win32 structures.
    if (process.arch !== "x64" && process.arch !== "arm64") throw unsafeStorage();
    // Use the canonical spelling reported by Win32, including expanded 8.3 names.
    const data = realpathSync.native(dataDir);

    if (!/^[a-z]:\\/i.test(data)) throw unsafeStorage();
    this.root = win32.join(data, "thread-secrets");
    this.#acl = new WindowsThreadSecretAcl();
    this.#pins = [];

    try {
      const drive = win32.parse(data).root;
      let path = drive;
      requireLocalAcls(this.#pin(path), drive);

      for (const component of win32.relative(drive, data).split("\\").filter(Boolean)) {
        path = win32.join(path, component);
        this.#pin(path);
      }

      // Never reuse a legacy root. Changing its ACL would leave previously granted handles usable.
      if (exists(this.root)) this.#purgeLegacyRoot();
      this.#newDirectory(this.root);
      this.#pin(this.root, this.#acl);
    } catch (error) {
      this.#unpin();
      throw error;
    }
  }

  #pin(path: string, acl?: WindowsThreadSecretAcl): bigint {
    const handle = openExisting(path, FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | (acl ? READ_CONTROL : 0));
    this.#pins.push(handle);
    requireDirectory(handle, path);
    acl?.verify(handle);

    return handle;
  }

  #unpin(): void {
    for (const handle of this.#pins.reverse()) kernel().CloseHandle(handle);
    this.#pins.length = 0;
  }

  #purgeLegacyRoot(): void {
    const handle = openExisting(this.root, DELETE | FILE_READ_ATTRIBUTES);

    try {
      requireDirectory(handle, this.root);
      purgeDirectoryContents(this.root, 1);
      deleteHandle(handle);
    } finally {
      kernel().CloseHandle(handle);
    }
  }

  #newDirectory(path: string): void {
    const name = wide(extendedPath(path));

    if (!kernel().CreateDirectoryW(ptr(name), ptr(this.#acl.attributes))) throw unsafeStorage();
  }

  #openThread(path: string, remove: boolean): bigint {
    const root = this.#pins.at(-1);

    if (root === undefined) throw unsafeStorage();
    this.#acl.verify(root);
    const access = FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | READ_CONTROL | (remove ? DELETE : 0);
    const handle = openExisting(path, access);

    try {
      requireDirectory(handle, path);
      this.#acl.verify(handle);

      return handle;
    } catch (error) {
      kernel().CloseHandle(handle);
      throw error;
    }
  }

  ensureThread(path: string): void {
    if (!exists(path)) this.#newDirectory(path);
    kernel().CloseHandle(this.#openThread(path, false));
  }

  #withFile<T>(path: string, access: number, use: (file: bigint) => T): T {
    const thread = this.#openThread(win32.dirname(path), false);

    try {
      const file = openExisting(path, access | FILE_READ_ATTRIBUTES);

      try {
        return use(file);
      } finally {
        kernel().CloseHandle(file);
      }
    } finally {
      kernel().CloseHandle(thread);
    }
  }

  hasFile(path: string): boolean {
    if (!exists(path)) return false;

    return this.#withFile(path, GENERIC_READ | READ_CONTROL, (file) => {
      regularFileSize(file, path);
      this.#acl.verify(file);

      return true;
    });
  }

  readFile(path: string): string | undefined {
    return this.#withFile(path, GENERIC_READ | READ_CONTROL, (file): string | undefined => {
      const size = regularFileSize(file, path);
      this.#acl.verify(file);

      return size >= 0n && size <= 32768n ? readValue(file, Number(size)) : undefined;
    });
  }

  writeFile(path: string, value: string): void {
    const directory = win32.dirname(path);

    if (!exists(directory)) this.#newDirectory(directory);
    const thread = this.#openThread(directory, false);

    try {
      const partial = `${path}.${crypto.randomUUID()}.partial`;
      const file = createFile(partial, this.#acl.attributes);
      let published = false;

      try {
        regularFileSize(file, partial);
        this.#acl.verify(file);
        writeValue(file, value);
        renameHandle(file, path);
        regularFileSize(file, path);
        published = true;
      } finally {
        try {
          if (!published) deleteHandle(file);
        } finally {
          kernel().CloseHandle(file);
        }
      }
    } finally {
      kernel().CloseHandle(thread);
    }
  }

  removeFile(path: string): void {
    if (!exists(path)) return;
    this.#withFile(path, DELETE, (file) => {
      if (checkedAttributes(file, path) & DIRECTORY) throw unsafeStorage();
      deleteHandle(file);
    });
  }

  removeThread(path: string): void {
    if (!exists(path)) return;
    const directory = this.#openThread(path, true);

    try {
      purgeDirectoryContents(path, 0);
      deleteHandle(directory);
    } finally {
      kernel().CloseHandle(directory);
    }
  }

  close(): void {
    const root = this.#pins.at(-1);

    if (root === undefined) return;

    try {
      requireDirectory(root, this.root);
      purgeDirectoryContents(this.root, 1);
    } finally {
      this.#unpin();
    }
  }
}
