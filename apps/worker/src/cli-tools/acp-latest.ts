import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { validAcpVersion } from "@canopy/domain/acp-agent-versions";
import { ACP_REGISTRY_LIST_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { z } from "zod";
import { abortable } from "../agent-tools/device-pool-state.ts";

const record = z.object({
  version: z.string().max(128),
  failed: z.boolean(),
  checkedAt: z.number().int().nonnegative().max(253402300799999),
});

/** Public version observations survive reconnects and worker restarts, including in manual-only mode. */
export class AcpLatest {
  readonly #records = new Map<string, z.infer<typeof record>>();
  readonly #checking = new Map<string, { done: Promise<void>; lifetime: AbortSignal }>();
  readonly #directory: string;

  constructor(
    dataDir: string,
    readonly now: () => number,
  ) {
    this.#directory = join(dataDir, "acp-cli-latest");
  }

  #saved(source: string) {
    const cached = this.#records.get(source);

    if (cached || !/^[a-f0-9]{64}$/.test(source)) return cached;
    const path = join(this.#directory, source);

    try {
      if (statSync(path).size > 1024) return undefined;
      const saved = record.parse(JSON.parse(readFileSync(path, "utf8")));
      this.#records.set(source, saved);

      return saved;
    } catch {
      return undefined;
    }
  }

  fields(source: string, agentId: string) {
    const saved = this.#saved(source);

    if (!saved) return {};

    return {
      latestVersion: validAcpVersion(agentId, saved.version) ? saved.version : "",
      latestError: saved.failed ? "Could not check the latest version on this worker." : "",
      latestCheckedAt: timestampFromDate(new Date(saved.checkedAt)),
    };
  }

  dueAt(source: string, minutes: number) {
    const now = this.now();
    const checked = this.#saved(source)?.checkedAt;

    return checked === undefined || checked > now ? now : checked + minutes * 60_000;
  }

  async check(
    agentId: string,
    source: string,
    load: (signal: AbortSignal) => Promise<string>,
    lifetime: AbortSignal,
  ): Promise<void> {
    if (lifetime.aborted || !/^[a-f0-9]{64}$/.test(source)) return;
    const pending = this.#checking.get(source);

    if (pending) {
      await pending.done;

      // Another instance sharing this source can still be assigned after the first one's check was cancelled.
      if (pending.lifetime.aborted && !lifetime.aborted) await this.check(agentId, source, load, lifetime);

      return;
    }

    const done = this.#check(agentId, source, load, lifetime).finally(() => this.#checking.delete(source));
    this.#checking.set(source, { done, lifetime });

    return done;
  }

  async #check(agentId: string, source: string, load: (signal: AbortSignal) => Promise<string>, lifetime: AbortSignal) {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(ACP_REGISTRY_LIST_TIMEOUT_MS)]);
    let version = this.#saved(source)?.version ?? "";
    let failed = false;

    try {
      signal.throwIfAborted();
      const result = await abortable(load(signal), signal);
      signal.throwIfAborted();

      if (validAcpVersion(agentId, result)) version = result;
      else failed = true;
    } catch {
      failed = true;
    }

    if (lifetime.aborted) return;
    const observed = { version, failed, checkedAt: this.now() };
    this.#records.set(source, observed);
    const path = join(this.#directory, source);
    const staging = path + "." + randomUUID();

    try {
      mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
      writeFileSync(staging, JSON.stringify(observed), { flag: "wx", mode: 0o600 });
      renameSync(staging, path);
    } catch {
      // Read-only or full disk: the worker can still report the observation from memory.
      await rm(staging, { force: true }).catch(() => {});
    }
  }
}
