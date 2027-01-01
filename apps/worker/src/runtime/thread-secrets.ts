import { realpathSync } from "node:fs";
import { join } from "node:path";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { create } from "@bufbuild/protobuf";
import {
  Provider,
  ThreadSecretReceiptSchema,
  type ThreadSecretDelivery,
  type ThreadSecretReceipt,
} from "@canopy/contracts";

import {
  projectSecretGuard,
  projectSecretValues,
  redactSecretText,
  rememberProjectSecretFile,
  secretPatterns,
} from "./project-secret-guard.ts";
import { ProjectSecretTurns } from "./project-secret-turns.ts";
import { loginRedactionValues, profileRedactionValues } from "./project-login-values.ts";
import { isWithin } from "../git/worktrees.ts";
import { canonicalPath } from "../git/checkout-paths.ts";
import { ThreadSecretDisk } from "./thread-secret-disk.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const activeStores = new Set<ThreadSecretFiles>();
const WINDOWS = process.platform === "win32";

// Output a harness already produced can arrive after the browser session closed.
const BROWSER_OUTPUT_DRAIN_MS = 30_000;

export function threadSecretRedactionValues(threadId?: string): string[] {
  return [...activeStores].flatMap((store) => store.redactionValues(threadId));
}

/** Values entered into this thread's browser: masked in its own output only. */
export function threadBrowserValues(threadId: string): string[] {
  return [...activeStores].flatMap((store) => store.browserValues(threadId));
}

/** Provider output masking for both manual and project secrets scoped to the current thread. */
export function threadSecretOutputGuard(threadId: string) {
  const values = () => [
    ...threadSecretRedactionValues(threadId),
    ...projectSecretValues(threadId),
    ...threadBrowserValues(threadId),
  ];

  return {
    hasValues: () => values().length > 0,
    redact: (text: string) => redactSecretText(text, secretPatterns(values())),
  };
}

interface BrowserValues {
  current: Set<string>;
  readonly closing: Set<{ values: Set<string>; timer: ReturnType<typeof setTimeout> }>;
}

interface SecretFile {
  readonly expires: number;
  readonly revision: number;
  readonly file: string;
  readonly threadId: string;
  readonly turnId: string;
  /** A browser login lease: the value lives only here, never in a file, and is dropped on removal. */
  memory?: string;
  revoked: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** Private materializations, never inside the workspace or the provider's environment. */
export class ThreadSecretFiles {
  readonly root: string;
  readonly #disk: ThreadSecretDisk;
  // A process can still emit a value after its file expires or its thread closes.
  readonly #redactions = new Map<string, Set<string>>();
  readonly #closed = new Set<string>();
  readonly #withoutSecrets = new Set<string>();
  readonly #entries = new Map<string, SecretFile>();
  readonly #pendingWrites = new Set<{ threadId: string }>();
  readonly #browser = new Map<string, BrowserValues>();
  readonly #turns = new ProjectSecretTurns((threadId, turnId) => this.#removeProjectFiles(threadId, turnId));
  readonly #projectThreads = new Set<string>();
  #projectTurnsDisabled = false;
  constructor(dataDir: string) {
    this.#disk = new ThreadSecretDisk(dataDir);
    this.root = this.#disk.root;
    activeStores.add(this);
  }
  threadDir(threadId: string): string {
    if (!UUID.test(threadId)) throw new Error("invalid thread secret owner");
    const dir = join(this.root, threadId);

    return this.#disk.ensureDirectory(dir) ? dir : "";
  }
  redactionValues(threadId?: string): string[] {
    if (threadId) return [...(this.#redactions.get(threadId) ?? [])];

    return [...new Set([...this.#redactions.values()].flatMap((values) => [...values]))];
  }
  #rememberManualValue(threadId: string, value: string): void {
    const values = this.#redactions.get(threadId) ?? new Set<string>();
    values.add(value);
    this.#redactions.set(threadId, values);
  }
  apply(
    delivery: ThreadSecretDelivery,
    beforeProjectWrite?: () => boolean,
    ...localWorkspaces: (string | undefined)[]
  ): ThreadSecretReceipt {
    const receipt = create(ThreadSecretReceiptSchema, {
      requestId: delivery.requestId,
      threadId: delivery.threadId,
      revision: delivery.revision,
      turnId: delivery.turnId,
      rejected: Boolean(delivery.turnId),
    });

    try {
      if (!UUID.test(delivery.requestId) || !UUID.test(delivery.threadId) || delivery.revision < 1) return receipt;
      const key = `${delivery.threadId}/${delivery.requestId}`;
      const previous = this.#entries.get(key);

      if (previous && (previous.revision > delivery.revision || previous.turnId !== delivery.turnId)) return receipt;
      const expires = delivery.expiresAt ? timestampDate(delivery.expiresAt).getTime() : 0;
      const project = Boolean(delivery.turnId);

      const eligible = delivery.memoryOnly
        ? this.#memoryTurnSignal(delivery.threadId, delivery.turnId)
        : this.projectTurnSignal(delivery.threadId, delivery.turnId);

      const retired = previous && (previous.revoked || previous.expires <= Date.now());

      if (
        !delivery.remove &&
        project &&
        (!eligible || retired || !Number.isFinite(expires) || expires <= Date.now() || !delivery.value)
      )
        return receipt;

      if (
        !delivery.remove &&
        (this.#withoutSecrets.has(delivery.threadId) || (this.#closed.has(delivery.threadId) && expires > Date.now()))
      )
        return receipt;
      const file = join(this.root, delivery.threadId, delivery.requestId);

      this.#disk.checkExistingDirectory(file);

      const entry = {
        expires,
        revision: delivery.revision,
        file,
        threadId: delivery.threadId,
        turnId: delivery.turnId,
        revoked: false,
      };

      if (delivery.remove || expires <= Date.now()) {
        if (!delivery.memoryOnly && !previous?.memory) this.#disk.removeFile(file);

        if (previous?.timer) clearTimeout(previous.timer);
        this.#entries.delete(key);

        if (!project || eligible) this.#entries.set(key, { ...entry, revoked: true });
        receipt.applied = true;
        receipt.rejected = false;

        return receipt;
      }

      if (delivery.memoryOnly) return this.#applyMemory(key, delivery, entry, receipt, beforeProjectWrite);

      if (!delivery.cwd || !this.#disk.available) return receipt;
      const root = realpathSync(this.root);

      // A worktree switch can leave the current harness in the previous cwd until the next turn.
      for (const cwd of new Set([delivery.cwd, ...localWorkspaces])) {
        if (!cwd) continue;
        const workspace = canonicalPath(cwd);

        if (isWithin(workspace, root) || isWithin(root, workspace)) return receipt;
      }

      if (previous?.revision === delivery.revision && this.#disk.hasFile(file)) {
        receipt.applied = true;
        receipt.rejected = false;
        receipt.file = file;

        return receipt;
      }

      if (project && beforeProjectWrite && !beforeProjectWrite()) return receipt;
      const parts = project && delivery.login ? loginRedactionValues(delivery.value) : [];

      if (project) rememberProjectSecretFile(delivery.threadId, [delivery.value, ...parts], file, delivery.requestId);

      this.#disk.writeFile(file, delivery.value);

      if (previous?.timer) clearTimeout(previous.timer);

      const timer = setTimeout(
        () => this.#removeEntry(key, true),
        Math.max(0, Math.min(expires - Date.now(), 2_147_483_647)),
      ).unref();

      if (project) {
        this.#turns.add(delivery.threadId, delivery.turnId, delivery.value, file, delivery.requestId);

        // A login file is JSON: its password and other parts can appear on their own in output.
        for (const value of parts) this.#turns.add(delivery.threadId, delivery.turnId, value);
      } else if (delivery.value) this.#rememberManualValue(delivery.threadId, delivery.value);
      this.#entries.set(key, { ...entry, timer });
      receipt.applied = true;
      receipt.rejected = false;
      receipt.file = file;
    } catch {
      /* Do not attach a delivery, its value, or an exception to diagnostics. */
    }

    return receipt;
  }
  #applyMemory(
    key: string,
    delivery: ThreadSecretDelivery,
    entry: SecretFile,
    receipt: ThreadSecretReceipt,
    beforeProjectWrite?: () => boolean,
  ): ThreadSecretReceipt {
    const login = loginRedactionValues(delivery.value);
    const values = delivery.login || login.length ? login : profileRedactionValues(delivery.value);

    if (!delivery.turnId || !values.length || (beforeProjectWrite && !beforeProjectWrite())) return receipt;
    const previous = this.#entries.get(key);

    if (previous?.timer) clearTimeout(previous.timer);

    const timer = setTimeout(
      () => this.#removeEntry(key, true),
      Math.max(0, Math.min(entry.expires - Date.now(), 2_147_483_647)),
    ).unref();

    for (const value of values)
      this.#turns.add(delivery.threadId, delivery.turnId, value, undefined, delivery.requestId);
    this.#entries.set(key, { ...entry, file: "", memory: delivery.value, timer });
    receipt.applied = true;
    receipt.rejected = false;

    return receipt;
  }

  /** A browser login lease of the running turn, read by Agent Browser only. */
  readProjectLogin(threadId: string, turnId: string, requestId: string): string | undefined {
    if (!UUID.test(threadId) || !UUID.test(requestId) || !this.#memoryTurnSignal(threadId, turnId)) return;
    const entry = this.#entries.get(`${threadId}/${requestId}`);

    if (!entry?.memory || entry.turnId !== turnId || entry.revoked || entry.expires <= Date.now()) return;

    return entry.memory;
  }

  /** Values entered into this thread's browser stay masked after the lease ends: the page can still hold them. */
  rememberBrowserValues(threadId: string, values: readonly string[]): void {
    if (!UUID.test(threadId) || this.#closed.has(threadId)) return;
    const known = this.#browser.get(threadId) ?? { current: new Set<string>(), closing: new Set() };

    for (const value of values) if (value) known.current.add(value);
    this.#browser.set(threadId, known);
  }

  /**
   * The browser session ended. Its values stay masked for output already on its way, then go; a session
   * opened meanwhile keeps its own.
   */
  forgetBrowserValues(threadId: string): void {
    const known = this.#browser.get(threadId);

    if (!known?.current.size) return;

    const closing = {
      values: known.current,
      timer: setTimeout(() => known.closing.delete(closing), BROWSER_OUTPUT_DRAIN_MS).unref(),
    };

    known.current = new Set();
    known.closing.add(closing);
  }

  browserValues(threadId: string): string[] {
    const known = this.#browser.get(threadId);

    if (!known) return [];

    return [...new Set([...known.current, ...[...known.closing].flatMap((closing) => [...closing.values])])];
  }

  beginProjectTurn(threadId: string, turnId: string): void {
    if (
      this.#projectTurnsDisabled ||
      !UUID.test(threadId) ||
      !turnId ||
      this.#closed.has(threadId) ||
      this.#withoutSecrets.has(threadId)
    )
      return;
    this.#projectThreads.add(threadId);
    this.#turns.begin(threadId, turnId);
  }

  projectTurnSignal(threadId: string, turnId: string): AbortSignal | undefined {
    return this.#closed.has(threadId) ? undefined : this.#turns.signal(threadId, turnId);
  }

  #memoryTurnSignal(threadId: string, turnId: string): AbortSignal | undefined {
    return this.#closed.has(threadId) ? undefined : this.#turns.memorySignal(threadId, turnId);
  }

  requestProjectTurnSignal(threadId: string, turnId: string): AbortSignal | undefined {
    return this.#closed.has(threadId) ? undefined : this.#turns.requestSignal(threadId, turnId);
  }

  async beforePrivateWrite<T>(threadId: string, write: () => Promise<T>) {
    const pending = { threadId };
    this.#pendingWrites.add(pending);

    try {
      return await write();
    } finally {
      this.#pendingWrites.delete(pending);
    }
  }
  hasPrivateFile(threadId: string): boolean {
    if ([...this.#pendingWrites].some((entry) => entry.threadId === threadId)) return true;

    // A revoked file can still exist while a failed removal is awaiting retry.
    return [...this.#entries.values()].some(
      (entry) => entry.threadId === threadId && entry.file && (entry.timer || this.#disk.hasFile(entry.file)),
    );
  }
  projectFileAvailable(threadId: string, turnId: string, file: string): boolean {
    if (!this.projectTurnSignal(threadId, turnId)) return false;

    return [...this.#entries.values()].some(
      (entry) =>
        Boolean(entry.file) &&
        entry.file === file &&
        entry.threadId === threadId &&
        entry.turnId === turnId &&
        !entry.revoked &&
        entry.expires > Date.now() &&
        this.#disk.hasFile(entry.file),
    );
  }

  readManualSecret(threadId: string, requestId: string): string | undefined {
    if (!UUID.test(threadId) || !UUID.test(requestId) || this.#closed.has(threadId)) return;
    const entry = this.#entries.get(`${threadId}/${requestId}`);

    if (!entry || entry.turnId || entry.revoked || entry.expires <= Date.now()) return;

    return this.#disk.readFile(entry.file);
  }

  fenceProjectTurn(threadId: string, turnId: string): void {
    this.#turns.fence(threadId, turnId);
  }

  fenceProjectTurns(): void {
    this.#turns.fenceAll();
  }

  disableProjectTurns(): void {
    this.#projectTurnsDisabled = true;
    this.fenceProjectTurns();
  }

  finishProjectTurn(threadId: string, turnId: string): void {
    this.#turns.finish(threadId, turnId);
  }

  trackProjectBackground(threadId: string, turnId: string, itemId: string, running: boolean): void {
    this.#turns.background(threadId, turnId, itemId, running);
  }

  #removeProjectFiles(threadId: string, turnId: string): void {
    for (const [key, entry] of this.#entries) {
      if (entry.threadId === threadId && entry.turnId === turnId) this.#removeEntry(key, false);
    }
  }

  #removeEntry(key: string, keepRevision: boolean): void {
    const entry = this.#entries.get(key);

    if (!entry) return;
    entry.revoked = true;
    delete entry.memory;

    if (entry.timer) clearTimeout(entry.timer);
    delete entry.timer;

    try {
      if (entry.file) this.#disk.removeFile(entry.file);

      if (!keepRevision) this.#entries.delete(key);
    } catch {
      entry.timer = setTimeout(() => this.#removeEntry(key, keepRevision), 1_000).unref();
    }
  }

  /** A provider switch can leave manual files, or their gateway redeliveries, on the same thread. */
  setProvider(threadId: string, provider: Provider): void {
    if (provider !== Provider.ACP) {
      this.#withoutSecrets.delete(threadId);

      return;
    }

    if (this.#withoutSecrets.has(threadId)) return;

    if (!UUID.test(threadId)) throw new Error("invalid thread secret owner");
    this.#removeThreadFiles(threadId);
    this.#withoutSecrets.add(threadId);
  }
  #removeThreadFiles(threadId: string): void {
    projectSecretGuard(threadId).reset();
    this.#turns.finishThread(threadId);
    this.#projectThreads.delete(threadId);

    for (const [key, entry] of this.#entries) {
      if (entry.threadId !== threadId) continue;

      if (entry.turnId) this.#removeEntry(key, false);
      else if (WINDOWS) this.#removeEntry(key, true);
      else if (entry.timer) {
        clearTimeout(entry.timer);
        delete entry.timer;
      }
    }

    this.#disk.removeThread(join(this.root, threadId));
  }
  closeThread(threadId: string): void {
    if (!UUID.test(threadId)) throw new Error("invalid thread secret owner");
    this.#closed.add(threadId);
    this.forgetBrowserValues(threadId);
    this.#removeThreadFiles(threadId);
  }
  openThread(threadId: string): void {
    if (!UUID.test(threadId)) throw new Error("invalid thread secret owner");
    this.#closed.delete(threadId);
  }
  close(): void {
    activeStores.delete(this);
    this.#turns.close();

    for (const threadId of this.#projectThreads) projectSecretGuard(threadId).reset();
    this.#projectThreads.clear();

    for (const entry of this.#entries.values()) if (entry.timer) clearTimeout(entry.timer);
    this.#entries.clear();
    this.#redactions.clear();

    for (const known of this.#browser.values()) for (const closing of known.closing) clearTimeout(closing.timer);
    this.#browser.clear();
    this.#closed.clear();
    this.#withoutSecrets.clear();

    this.#disk.close();
  }
}
