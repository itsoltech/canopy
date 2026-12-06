import { Directory, File, Paths } from "expo-file-system";
import { cacheLimits, PersistentThreadCache, type CacheFile, type ThreadCacheStorage } from "./thread-cache";

const filename = /^(\d+)-([a-z0-9_~-]+)\.bin$/;

class NativeThreadStorage implements ThreadCacheStorage {
  #time = Date.now();
  #files: Map<string, CacheFile> | undefined;
  #dirCreated = false;
  constructor(readonly directory: Directory) {}

  async list(): Promise<CacheFile[]> {
    if (this.#files) return [...this.#files.values()];

    if (!this.directory.exists) {
      this.#files = new Map();

      return [];
    }

    this.#dirCreated = true;
    const files = new Map<string, CacheFile>();

    for (const file of this.directory.list()) {
      const match = filename.exec(file.name);

      if (!(file instanceof File) || !match) {
        file.delete();
        continue;
      }

      const accessed = Number(match[1]);
      this.#time = Math.max(this.#time, accessed);
      files.set(file.name, { name: file.name, accessed, id: match[2]!, bytes: file.size });
    }

    this.#files = files;

    return [...files.values()];
  }

  read(name: string) {
    return new File(this.directory, name).bytes();
  }

  async write(id: string, bytes: Uint8Array) {
    if (!this.#dirCreated) {
      this.directory.create({ idempotent: true, intermediates: true });
      this.#dirCreated = true;
    }

    const temp = new File(this.directory, "pending");
    await temp.write(bytes);
    const name = this.#name(id);
    await temp.move(new File(this.directory, name), { overwrite: true });
    this.#files?.set(name, { name, accessed: this.#time, id, bytes: bytes.byteLength });
  }

  async touch(name: string, id: string) {
    const destination = this.#name(id);

    if (destination === name) return;
    await new File(this.directory, name).move(new File(this.directory, destination), { overwrite: true });

    if (this.#files) {
      const existing = this.#files.get(name);
      this.#files.delete(name);

      if (existing) this.#files.set(destination, { ...existing, name: destination, accessed: this.#time });
    }
  }

  async remove(name: string) {
    const file = new File(this.directory, name);

    if (file.exists) file.delete();
    this.#files?.delete(name);
  }

  async clear() {
    this.#files = new Map();
    this.#dirCreated = false;

    if (this.directory.exists) this.directory.delete();
  }

  #name(id: string) {
    this.#time = Math.max(Date.now(), this.#time + 1);

    return `${this.#time}-${id}.bin`;
  }
}

/** Device id and pinned certificate isolate pairings; orphaned scopes are removed before mounting screens. */
export async function prepareThreadCache(session: { deviceId: string; fingerprint: string } | null) {
  const storage = await prepareSnapshotStorage("thread-snapshots-v1", session);

  if (!storage) return null;

  return new PersistentThreadCache(storage, cacheLimits, (task) => {
    const id = requestIdleCallback(task, { timeout: 2000 });

    return () => cancelIdleCallback(id);
  });
}

/** Both caches use the existing app-private atomic file adapter, with independent versioned namespaces. */
export async function prepareSnapshotStorage(
  namespace: string,
  session: { deviceId: string; fingerprint: string } | null,
) {
  const parent = new Directory(Paths.cache, namespace);
  parent.create({ idempotent: true, intermediates: true });
  const scope = session ? `${session.deviceId}-${session.fingerprint}` : "";

  if (scope && !/^[a-f0-9-]+$/.test(scope)) throw new Error("Invalid cache pairing");

  for (const entry of parent.list()) if (entry.name !== scope) entry.delete();

  return session ? new NativeThreadStorage(new Directory(parent, scope)) : null;
}
