import { AgentTool, type AgentPreviewInput, type RunAgentTool, type AgentToolSessionDefaults } from "@canopy/contracts";
import type { AgentTools } from "../agent-tools/index.ts";
import { BROWSER_MASKS_LOST } from "@canopy/domain/agent-tool-settings";
import { BrowserMasksLost } from "../agent-tools/browser-handoff.ts";
import { browserPreview, PrivateReturnBlocked } from "./browser.ts";
import { screenshotPreview } from "./screenshots.ts";
import { followDesktopPreview } from "./desktop-follow-preview.ts";
import { CapturePacing, type Capture } from "./capture-pacing.ts";
import { FrameDemand } from "./frame-demand.ts";
import { PreviewRuntime } from "./runtime.ts";
import { PreviewInputQueue } from "./input-queue.ts";
import { PreviewWatch, previewMetadata, refreshPreviewFrame } from "./watch.ts";
import type { PreviewBackend, PreviewUpdate } from "./types.ts";

function cancellable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error("Preview stopped"));
    signal.addEventListener("abort", abort, { once: true });
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );

    if (signal.aborted) abort();
  });
}

export class PreviewGroup {
  readonly watches = new Map<string, PreviewWatch>();
  readonly demand = new FrameDemand();
  readonly pacing = new CapturePacing();
  readonly #input: PreviewInputQueue;
  readonly #browser;
  #returning = false;
  readonly #abort = new AbortController();
  readonly #ready: Promise<PreviewBackend>;
  readonly #followAgent: boolean;
  #backend: PreviewBackend | undefined;
  #starting: Promise<void> | undefined;
  #metadata: PreviewUpdate = { state: "connecting" };
  #frame: PreviewUpdate | undefined;
  #frameCurrent: (() => boolean) | undefined;
  #currentCursor: PreviewRuntime["desktopCursor"] | undefined;
  #closed: Promise<void> | undefined;

  constructor(
    tools: AgentTools,
    scope: RunAgentTool,
    fail: (detail: string) => void,
    activeGroups: (source: Capture["source"]) => number,
    defaults?: AgentToolSessionDefaults,
    followAgent = false,
    leasedDevice = false,
    control?: { id: string; maskKey: Uint8Array; returned: () => void },
  ) {
    this.#followAgent = followAgent;

    if (scope.tool === AgentTool.BROWSER) {
      this.#browser = tools.browserHandoffs.watch(
        scope.session,
        control?.id ?? "",
        this.#abort.signal,
        () => {
          if (!this.#abort.signal.aborted) fail("The owner took control in Browser Preview.");

          return this.close();
        },
        () => control?.returned(),
        control?.maskKey,
      );
    }

    this.#ready = this.#open(tools, scope, fail, activeGroups, defaults, leasedDevice);
    void this.#ready.catch((error) => {
      if (!this.#abort.signal.aborted) fail(error instanceof Error ? error.message : "Preview could not start");
    });
    this.#input = new PreviewInputQueue(
      () => this.#ready,
      (owner, error) => {
        if (
          this.#returning &&
          control &&
          (error instanceof PrivateReturnBlocked || error instanceof BrowserMasksLost)
        ) {
          this.#returning = false;
          const detail = error instanceof BrowserMasksLost ? BROWSER_MASKS_LOST : error.message;
          this.watches.get(owner)?.offer({ state: "return-blocked", browserHandoffId: control.id, detail });

          return;
        }

        if (this.#returning) {
          if (!this.#abort.signal.aborted) fail("Browser control could not be returned. Reopen Browser Preview.");

          return;
        }

        this.watches.get(owner)?.offer({ ...this.#metadata, state: "ready", detail: error.message.slice(0, 4096) });
      },
    );
  }

  async #open(
    tools: AgentTools,
    scope: RunAgentTool,
    fail: (detail: string) => void,
    activeGroups: (source: Capture["source"]) => number,
    defaults: AgentToolSessionDefaults | undefined,
    leasedDevice: boolean,
  ): Promise<PreviewBackend> {
    const signal = this.#abort.signal;

    if (this.#browser?.ready) await cancellable(this.#browser.ready(), signal);
    const resolved = await cancellable(tools.resolvePreviewScope(scope, defaults), signal);
    signal.throwIfAborted();
    const localDaemon = { ...resolved.env, AGENT_DEVICE_DAEMON_TRANSPORT: "socket" };

    const runtime = new PreviewRuntime(
      leasedDevice ? { ...resolved, env: localDaemon } : resolved,
      signal,
      this.#followAgent,
    );

    this.#currentCursor = () => runtime.desktopCursor();

    const context = {
      runtime,
      signal,
      emit: (update: PreviewUpdate, stillCurrent?: () => boolean) => {
        if (signal.aborted || (stillCurrent && !stillCurrent())) return;
        const bounded = previewMetadata(update);

        if (this.#followAgent) {
          // Keep the model's current image for late joiners even after other viewers receive live frames.
          if (!bounded.followingAgent) {
            this.#frame = bounded.agentObservation ? bounded : undefined;
            this.#frameCurrent = this.#frame && stillCurrent;
          }
        } else if (bounded.state === "frame") {
          this.#frame =
            bounded.data?.byteLength && (scope.tool === AgentTool.BROWSER || bounded.targetId) ? bounded : undefined;
          this.#frameCurrent = stillCurrent;
        } else this.#frame = refreshPreviewFrame(this.#frame, bounded, this.#frameCurrent);

        const {
          data: _data,
          cursor: _cursor,
          followingAgent: _following,
          agentObservation: _observation,
          ...metadata
        } = bounded;

        if (!this.#followAgent || bounded.state !== "frame")
          this.#metadata = {
            ...this.#metadata,
            ...metadata,
            state: bounded.state === "connecting" ? "connecting" : "ready",
          };

        if (bounded.state === "frame") this.pacing.observe(bounded);

        for (const watch of this.watches.values()) watch.offer(bounded, this.#currentCursor, stillCurrent);

        if (bounded.state === "error") fail(bounded.detail ?? "Preview backend failed");
      },
      waitForCapacity: (sourceSignal: AbortSignal, previous?: Capture, refreshAt = Infinity) =>
        this.demand.wait(sourceSignal, () =>
          Math.max(0, Math.min(refreshAt - Date.now(), this.pacing.waitMs(this.watches, activeGroups, previous))),
        ),
    };

    const backend = this.#followAgent
      ? followDesktopPreview(context)
      : scope.tool === AgentTool.BROWSER
        ? browserPreview(context, this.#browser?.handoff)
        : screenshotPreview(context);

    this.#backend = backend;
    this.#starting = backend.start();
    await cancellable(this.#starting, signal);

    return backend;
  }

  enqueue(owner: string, inputs: readonly AgentPreviewInput[]): void {
    if (this.#returning) return;
    const handoff = this.#browser?.handoff;
    const returning = inputs[0]?.kind === "return-browser";

    if ((handoff || returning) && !handoff?.acquired) throw new Error("Wait for browser control before sending input.");
    this.#returning = returning;
    this.#input.enqueue(owner, inputs);

    if (this.pacing.resume()) this.demand.changed();
  }

  add(watch: PreviewWatch): void {
    this.pacing.resume();
    this.watches.set(watch.id, watch);
    this.#input.add(watch.id);
    watch.offer(this.#metadata);

    if (this.#frame) {
      const cursor = this.#frame.cursor;
      watch.offer(
        cursor ? { ...this.#frame, cursor: { ...cursor, click: false } } : this.#frame,
        this.#currentCursor,
        this.#frameCurrent,
      );
    }

    this.demand.changed();
  }

  async remove(id: string): Promise<void> {
    this.watches.delete(id);
    this.demand.changed();

    if (!this.watches.size) await this.close();
    else await this.#input.remove(id);
  }

  close(): Promise<void> {
    if (this.#closed) return this.#closed;
    this.#frame = undefined;
    this.#frameCurrent = undefined;
    this.#abort.abort();
    this.#closed = this.#finish().finally(() => this.#browser?.release());

    return this.#closed;
  }

  async #finish(): Promise<void> {
    await Promise.allSettled([this.#ready, this.#input.close()]);
    // Abort rejects the admission promise before a CLI acquiring a browser stream has finished.
    // Wait for that acquisition/release too, before native session cleanup can run.
    await this.#starting?.catch(() => undefined);
    await this.#backend?.close().catch(() => undefined);
  }
}
