import { constants, mkdtempSync, rmSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { MAX_BYTES } from "./manifest.ts";
import { materializeSnapshot } from "./snapshot.ts";
import type { ArtifactWriter } from "./frames.ts";

const TTL_MS = 30 * 60_000;
const PROJECT_BYTES = 2 * MAX_BYTES;
const TOTAL_BYTES = 4 * MAX_BYTES;

interface Entry {
  key: string;
  scope: string;
  path: string;
  bytes: number;
  uses: number;
  ready: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** Only verified, plain staging files enter this cache. Native tools only see a separate per-call copy. */
export class ArtifactCache {
  readonly #entries = new Map<string, Entry>();

  constructor(readonly root: string) {}

  #drop(entry: Entry) {
    if (this.#entries.get(entry.key) !== entry) return;
    clearTimeout(entry.timer);
    this.#entries.delete(entry.key);
    rmSync(entry.path, { recursive: true, force: true });
  }

  #touch(entry: Entry) {
    clearTimeout(entry.timer);

    if (this.#entries.get(entry.key) !== entry) return;
    this.#entries.delete(entry.key);
    this.#entries.set(entry.key, entry);

    if (!entry.uses) entry.timer = setTimeout(() => this.#drop(entry), TTL_MS).unref();
  }

  #room(scope: string, bytes: number) {
    for (;;) {
      const all = [...this.#entries.values()];
      const project = all.filter((e) => e.scope === scope);
      const total = (list: Entry[]) => list.reduce((sum, e) => sum + e.bytes, bytes);
      const overProject = project.length >= 16 || total(project) > PROJECT_BYTES;

      if (!overProject && all.length < 64 && total(all) <= TOTAL_BYTES) return true;
      const oldest = (overProject ? project : all).find((e) => !e.uses);

      if (!oldest) return false;
      this.#drop(oldest);
    }
  }

  async save(scope: string, writer: ArtifactWriter, check: () => void) {
    const key = scope + "/" + writer.manifest.sha256;
    const bytes = Number(writer.manifest.bytes);

    if (this.#entries.has(key) || !this.#room(scope, bytes)) return;
    const entry: Entry = { key, scope, bytes, path: mkdtempSync(join(this.root, "cache-")), uses: 1, ready: false };
    this.#entries.set(key, entry);

    try {
      await cp(writer.space, entry.path, { recursive: true, mode: constants.COPYFILE_FICLONE });
      check();
      entry.ready = true;
      entry.uses = 0;
      this.#touch(entry);
    } catch {
      this.#drop(entry);
      // The verified staging copy remains installable when the volume cannot also retain a cache copy.
      check();
    }
  }

  async restore(scope: string, writer: ArtifactWriter, check: () => void) {
    const entry = this.#entries.get(scope + "/" + writer.manifest.sha256);

    if (!entry?.ready) return false;
    entry.uses++;
    this.#touch(entry);

    try {
      await materializeSnapshot(entry.path, writer, check);

      return true;
    } catch (error) {
      this.#drop(entry);
      throw error;
    } finally {
      entry.uses--;
      this.#touch(entry);
    }
  }

  clear() {
    for (const entry of this.#entries.values()) this.#drop(entry);
  }
}
