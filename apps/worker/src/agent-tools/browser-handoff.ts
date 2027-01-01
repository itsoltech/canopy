import type { AgentPreviewInput } from "@canopy/contracts";
import { checkpointMasks, saveMasks } from "./browser-mask-store.ts";
import { BrowserResets } from "./browser-reset.ts";
import { PRIVATE_BROWSER } from "./browser-private-view.ts";
import { MASK_VERSION, PrivateBrowserInput } from "./browser-private-input.ts";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { forgetSessionLogins, sessionMarked } from "./browser-logins.ts";
import { browserSessionQueue } from "./browser-session.ts";
import type { MacSessionReader } from "./mac-session.ts";
import { serializeAgentTool } from "./queue.ts";

export const BROWSER_PAUSED =
  "Browser automation is paused. Wait for the owner to return control in Browser Preview. If the browser is gone, the owner can choose Reset browser there. Never repeat an unconfirmed action.";

export class BrowserMasksLost extends Error {}

export const BROWSER_UNCONFIRMED =
  "The previous browser action has no confirmed reply. Do not retry. Check the current page with a snapshot and ask the owner to review it and return control in Browser Preview.";

interface FreshPage {
  document: string;
  scope: string;
  url: string;
}

function recoveryKey(session: string, grant: string, url: string) {
  return createHash("sha256")
    .update(JSON.stringify(["vault-login-v1", session, grant, url]))
    .digest("hex");
}

interface Viewer {
  readonly exclusive: boolean;
  readonly signal: AbortSignal;
  stop(): Promise<void>;
}

export interface BrowserHandoff {
  readonly id: string;
  readonly recovering: boolean;
  needsResetIfDisconnected(): boolean;
  readonly acquired: boolean;
  acquire(): void;
  observe(input: AgentPreviewInput): void;
  returnControl(live: () => Promise<false | string>): Promise<void>;
}

/** All WorkerLinks share the same AgentTools. Both the pause and the restriction survive a link or process restart. */
export class BrowserHandoffs {
  readonly #resets = new BrowserResets();
  readonly #viewers = new Map<string, Set<Viewer>>();
  readonly #private = new Map<string, PrivateBrowserInput>();
  readonly #fresh = new Map<string, FreshPage>();
  readonly #recovery = new WeakMap<PrivateBrowserInput, string>();
  #closed = false;
  readonly #pending = new Map<string, Set<symbol>>();

  constructor(
    private readonly dataDir: string,
    private readonly readSession?: MacSessionReader,
  ) {}

  unconfirmed(session: string): boolean {
    return Boolean(lstatSync(this.#marker(session) + ".unconfirmed", { throwIfNoEntry: false }));
  }

  /** Reserve before native dispatch. No arguments, page contents or account identifiers go to disk. */
  reserveInput(session: string) {
    if (this.readSession?.() !== "locked") return;
    const marker = this.#marker(session) + ".unconfirmed";
    mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
    writeFileSync(marker, "", { flag: "wx", mode: 0o600, flush: true });

    return () => unlinkSync(marker);
  }

  #clearUnconfirmed(session: string) {
    if (this.unconfirmed(session)) unlinkSync(this.#marker(session) + ".unconfirmed");
  }

  #marker(session: string): string {
    return join(this.dataDir, "browser-handoffs", createHash("sha256").update(session).digest("hex"));
  }

  // A marker alone never permits a read. Only a verified snapshot or a new handback can resume.
  privateInput(session: string): PrivateBrowserInput | null | undefined {
    return (
      this.#private.get(session) ??
      (lstatSync(this.#marker(session) + ".private", { throwIfNoEntry: false }) ? null : undefined)
    );
  }

  #protect(session: string, key?: Uint8Array): void {
    if (this.privateInput(session) !== undefined) return;
    mkdirSync(dirname(this.#marker(session)), { recursive: true, mode: 0o700 });
    const input = new PrivateBrowserInput();
    saveMasks(this.#marker(session) + ".private", session, input, key, "wx");
    this.#private.set(session, input);
  }

  restartCandidate(session: string, key: Uint8Array) {
    const marker = readFileSync(this.#marker(session) + ".private", "utf8");

    return PrivateBrowserInput.restore(session, marker, key);
  }

  // Called in the session queue only after checking the live document or confirming Chrome is gone.
  resume(session: string, restored?: { input: PrivateBrowserInput; key: Uint8Array }) {
    if (
      this.#closed ||
      this.paused(session) ||
      this.unconfirmed(session) ||
      this.#pending.has(session) ||
      sessionMarked(session) ||
      this.privateInput(session) !== null ||
      this.recoverable(session)
    )
      return false;
    this.#resets.invalidate(session);

    if (restored) {
      checkpointMasks(this.#marker(session) + ".private", session, restored.input, restored.key);
      this.#private.set(session, restored.input);
    } else {
      unlinkSync(this.#marker(session) + ".private");
    }

    return true;
  }

  #takeControl(session: string, key?: Uint8Array) {
    this.#resets.invalidate(session);
    this.#fresh.delete(session);
    const current = this.privateInput(session);

    if (current === undefined) return this.#protect(session, key);

    if (current) {
      current.discardControls();

      if (current.vault || current.profile) this.#suspendRecovery(session);
    } else {
      const marker = readFileSync(this.#marker(session) + ".private", "utf8");
      const input = PrivateBrowserInput.restore(session, marker, key);

      if (input) this.#private.set(session, input);
      // A takeover cancels any vault restore. A temporarily missing mask key must
      // not destroy a checkpoint unless the owner actually enters new text.
      else if (!marker.startsWith(MASK_VERSION)) this.#suspendRecovery(session);
    }
  }

  hasSavedMasks(session: string) {
    return readFileSync(this.#marker(session) + ".private", "utf8").startsWith(MASK_VERSION);
  }

  freshPage(session: string, page?: FreshPage) {
    if (page && !this.#viewers.has(session)) this.#fresh.set(session, page);
    else this.#fresh.delete(session);
  }

  /** Consume the initial document or the last confirmed handback. An uncertain attempt
   * leaves document empty until the owner explicitly returns the browser. */
  protectVault(session: string, grant: string, profile = false) {
    const current = this.privateInput(session);
    const fresh = current === undefined ? this.#fresh.get(session) : undefined;

    // Filling a profile on a logged-in site keeps the original sign-in grant pinned.
    const scope = profile
      ? (current?.vault?.scope ?? current?.profile?.scope)
      : current?.vault?.grant === grant
        ? current.vault.scope
        : undefined;

    const binding =
      current === undefined ? fresh : current && scope ? { scope, document: current.document } : undefined;

    if (!binding?.document || !binding.scope || current?.closed) throw new Error(BROWSER_PAUSED);
    this.#fresh.delete(session);
    this.#protect(session);
    const input = this.#private.get(session);

    if (!input) throw new Error(BROWSER_PAUSED);

    if (profile) input.profile = { grant, scope: binding.scope };
    else input.vault = { grant, scope: binding.scope };

    if (fresh && !profile && fresh.url.length <= 2048 && !/[?#]/.test(fresh.url))
      this.#recovery.set(input, recoveryKey(session, grant, fresh.url));
    input.discardControls();
    this.#suspendRecovery(session);
    input.document = "";

    return { input, document: binding.document, scope: binding.scope };
  }

  // The marker always forbids unfiltered reads. Only its exact digest permits
  // a replacement browser. Empty (including older markers) means owner review.
  #suspendRecovery(session: string) {
    writeFileSync(this.#marker(session) + ".private", "", { mode: 0o600, flush: true });
    const input = this.#private.get(session);

    if (input) delete input.suspendRecovery;
  }

  confirmLogin(session: string, input: PrivateBrowserInput) {
    const key = this.#recovery.get(input);

    if (!key || !input.document || input.closed || this.#private.get(session) !== input || this.#marked(session))
      return;
    writeFileSync(this.#marker(session) + ".private", key, { mode: 0o600, flush: true });
    input.suspendRecovery = () => {
      this.#suspendRecovery(session);

      return () => this.confirmLogin(session, input);
    };
  }

  recoverable(session: string) {
    return (
      !this.#closed &&
      !this.#marked(session) &&
      this.privateInput(session) !== undefined &&
      /^[a-f0-9]{64}$/.test(readFileSync(this.#marker(session) + ".private", "utf8"))
    );
  }

  // Called only inside the exclusive vault reservation and the session queue.
  recoverySource(session: string, grant: string, url: string) {
    const input = this.privateInput(session);

    if (
      this.#closed ||
      this.#marked(session) ||
      input === undefined ||
      (input && (input.closed || !input.document || input.vault?.grant !== grant)) ||
      readFileSync(this.#marker(session) + ".private", "utf8") !== recoveryKey(session, grant, url)
    )
      throw new Error(BROWSER_PAUSED);

    return input;
  }

  consumeRecovery(session: string, grant: string, url: string) {
    const previous = this.recoverySource(session, grant, url);
    this.#resets.invalidate(session);
    this.#suspendRecovery(session);
    previous?.close();
    this.#private.delete(session);

    // Stay private and unreadable until a brand new, verified browser is ready.
    return (page: FreshPage) => {
      if (this.#closed || this.#marked(session) || this.privateInput(session) !== null || page.url !== url)
        throw new Error(BROWSER_PAUSED);
      const input = new PrivateBrowserInput();
      input.vault = { grant, scope: page.scope };
      input.document = page.document;
      this.#recovery.set(input, recoveryKey(session, grant, url));
      this.#private.set(session, input);
    };
  }

  #marked(session: string): boolean {
    // existsSync also returns false for permission errors, which must never resume automation.
    return Boolean(lstatSync(this.#marker(session), { throwIfNoEntry: false }));
  }

  paused(session: string): boolean {
    return (
      this.#resets.active.has(session) ||
      this.#marked(session) ||
      [...(this.#viewers.get(session) ?? [])].some((v) => v.exclusive && !v.signal.aborted)
    );
  }

  /** A one-shot operation must also stay outside the owner's session, even while a return is pending. */
  async run<T>(session: string, work: () => Promise<T>): Promise<T> {
    if (this.paused(session)) throw new Error(BROWSER_PAUSED);

    return serializeAgentTool(
      browserSessionQueue(session),
      async () => {
        if (this.paused(session)) throw new Error(BROWSER_PAUSED);

        if (this.privateInput(session) !== undefined) throw new Error(PRIVATE_BROWSER);

        if (this.unconfirmed(session)) throw new Error(BROWSER_UNCONFIRMED);

        this.#fresh.delete(session);

        return work();
      },
      2_500,
    );
  }

  /** A native call blocked by a JS dialog can outlive the MCP response and the session queue slot. */
  track<T>(session: string, finished: Promise<T>): void {
    const pending = this.#pending.get(session) ?? new Set<symbol>();
    const token = Symbol();
    this.#pending.set(session, pending);
    pending.add(token);

    const done = () => {
      pending.delete(token);

      if (!pending.size) this.#pending.delete(session);
    };

    void finished.then(done, done);
  }

  /** Reserve synchronously, then drain old viewers outside the session queue (their input may need it). */
  watch(
    session: string,
    id: string,
    signal: AbortSignal,
    stop: () => Promise<void>,
    returned: () => void,
    maskKey?: Uint8Array,
  ) {
    if (this.#resets.active.has(session)) throw new Error(BROWSER_PAUSED);
    const viewers = this.#viewers.get(session) ?? new Set<Viewer>();
    const previous = [...viewers];

    if (previous.some((v) => v.exclusive && !v.signal.aborted))
      throw new Error("Another Browser Preview controls this session. Close it before reopening.");

    const marker = this.#marker(session);
    const recovering = this.#marked(session);

    if (recovering) {
      if (!id) throw new Error(BROWSER_PAUSED);

      if (id !== "manual" && readFileSync(marker, "utf8") !== id)
        throw new Error("Reopen the original browser request or take control in Browser Preview.");
    }

    const viewer = { exclusive: Boolean(id), signal, stop };
    viewers.add(viewer);
    this.#viewers.set(session, viewers);

    const release = () => {
      viewers.delete(viewer);

      if (!viewers.size) this.#viewers.delete(session);
    };

    if (!id) {
      this.#fresh.delete(session);

      return { release };
    }

    this.#resets.invalidate(session);
    const drained = Promise.all(previous.map((v) => v.stop()));
    let acquired = false;
    let dirty = false;

    const handoff: BrowserHandoff = {
      id,
      recovering,
      needsResetIfDisconnected: () => recovering || this.privateInput(session) === null,
      get acquired() {
        return acquired;
      },
      acquire: () => {
        signal.throwIfAborted();

        if (this.#resets.active.has(session)) throw new Error(BROWSER_PAUSED);

        if (handoff.acquired) return;

        // The pause marker retains the original request ID even on a manual recovery.
        if (!this.#marked(session)) {
          mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
          writeFileSync(marker, id, { flag: "wx", mode: 0o600, flush: true });
        }

        this.#takeControl(session, maskKey);
        acquired = true;
      },
      observe: (input) => {
        if (!handoff.acquired || signal.aborted || !viewers.has(viewer)) return;

        // Invalidate the previous masks durably before any new text reaches Chrome.
        if (!dirty && ["text", "key-down", "login-text"].includes(input.kind)) {
          this.#suspendRecovery(session);
          dirty = true;
        }

        this.#private.get(session)?.observe(input);
      },
      returnControl: (live) =>
        serializeAgentTool(browserSessionQueue(session), async () => {
          signal.throwIfAborted();

          const input = this.#private.get(session);

          if (!input || input.closed || input.exhausted) throw new BrowserMasksLost();
          const document = handoff.acquired && (await live());

          if (!document) throw new Error("Reopen the live browser to return control.");
          signal.throwIfAborted();

          // No await between checking the controlling watch, removing the pause and closing that watch.
          if (input.closed || input !== this.#private.get(session)) throw new BrowserMasksLost();
          this.#resets.invalidate(session);
          input.returned(document);
          saveMasks(this.#marker(session) + ".private", session, input, maskKey, "w");

          this.#clearUnconfirmed(session);
          unlinkSync(marker);
          returned();
        }),
    };

    const ready = async () => {
      await drained;
      await serializeAgentTool(browserSessionQueue(session), async () => {
        signal.throwIfAborted();

        if (this.#pending.has(session)) throw new Error("Finish the pending browser dialog before taking control.");
      });
    };

    return { release, handoff, ready };
  }

  close(): void {
    this.#closed = true;

    for (const input of this.#private.values()) input.close();
    this.#private.clear();
    this.#fresh.clear();
  }

  #blocked(session: string) {
    if (this.#closed || this.#pending.has(session)) return false;
    const input = this.privateInput(session);

    // Lost filters cannot be replaced under an existing live page. A disconnected
    // takeover can also leave a pause with no Chrome to hand back.
    return (
      input === null ||
      input?.exhausted ||
      input?.closed ||
      (this.#marked(session) && ![...(this.#viewers.get(session) ?? [])].some((v) => v.exclusive && !v.signal.aborted))
    );
  }

  async reset(session: string, token: string, close: () => Promise<void>) {
    if (!token) return !this.#resets.active.has(session) && this.#blocked(session) ? this.#resets.offer(session) : "";

    await this.#resets.confirm(session, token, async () => {
      if (!this.#blocked(session)) throw new Error(BROWSER_PAUSED);

      // Stop and drain Preview outside the queue: pending inputs can need the same slot.
      await Promise.all([...(this.#viewers.get(session) ?? [])].map((viewer) => viewer.stop()));
      await serializeAgentTool(browserSessionQueue(session), async () => {
        if (this.#viewers.has(session) || !this.#blocked(session)) throw new Error(BROWSER_PAUSED);
        await this.archive(session, close);
      });
    });

    return "";
  }

  /** Only verified native cleanup can clear a pause, during archive or an explicit browser reset. */
  async archive(session: string, close: () => Promise<void>): Promise<void> {
    this.#resets.invalidate(session);

    if (
      sessionMarked(session) ||
      this.#marked(session) ||
      this.privateInput(session) !== undefined ||
      this.unconfirmed(session)
    ) {
      await close();
      this.#clearUnconfirmed(session);

      if (this.privateInput(session) !== undefined) {
        unlinkSync(this.#marker(session) + ".private");
        this.#private.get(session)?.discardControls();
        this.#private.delete(session);
      }

      if (this.#marked(session)) unlinkSync(this.#marker(session));
    }

    this.#fresh.delete(session);
    forgetSessionLogins(session);
  }
}
