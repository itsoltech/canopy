import { BROWSER_TAB_ID, MAX_PREVIEW_FPS } from "@canopy/domain/agent-tool-settings";
import type { AgentPreviewInput } from "@canopy/contracts";
import { z } from "zod";
import { Match } from "effect";
import { captureSample } from "./capture-pacing.ts";
import { jpegFrame } from "./frames.ts";
import { previewLoginText, retireOrphanedPreview } from "./browser-login-input.ts";
import type { BrowserHandoff } from "../agent-tools/browser-handoff.ts";
import { assertPrivateFieldsClear } from "../agent-tools/browser-private-fields.ts";
import { browserCommand, browserSessionQueue } from "../agent-tools/browser-session.ts";
import { serializeAgentTool } from "../agent-tools/queue.ts";
import type { PreviewBackend, PacedPreviewContext, PreviewUpdate } from "./types.ts";
import type { JsonValue } from "./runtime.ts";
import {
  acquireBrowserStream,
  closeBrowserTab,
  releaseBrowserStream,
  type BrowserLease,
  BrowserViewport,
  errorMessage,
  frameMessage,
  buttonHeldElsewhere,
  keyHeldElsewhere,
  heldInput,
  keyboardMessage,
  MAX_STREAM_MESSAGE,
  messageType,
  mouseButton,
  previewText,
  statusMessage,
  streamStatus,
  sendBrowserText,
  tabsMessage,
  urlMessage,
} from "./browser-support.ts";

const streamText = z.string().max(MAX_STREAM_MESSAGE);
const initialStream = { mode: "stream", viewportWidth: 0, viewportHeight: 0 };

export class PrivateReturnBlocked extends Error {}

class BrowserPreview implements PreviewBackend {
  readonly #context: PacedPreviewContext;
  readonly #owners = new Set<string>();
  readonly #viewport = new BrowserViewport();
  #socket: WebSocket | undefined;
  #lease: BrowserLease | undefined;
  #closed = false;
  #closing: Promise<void> | undefined;
  #processing = false;
  #tabRevision = 0;
  readonly #pacing = new AbortController();

  #metadata: PreviewUpdate = { ...initialStream };
  readonly #abort = () => void this.close().catch(() => undefined);

  constructor(
    context: PacedPreviewContext,
    private readonly handoff?: BrowserHandoff,
  ) {
    this.#context = context;
  }

  async start(): Promise<void> {
    const context = this.#context;

    if (context.runtime.scope.target) throw new Error("Browser previews use the session tabs");
    context.signal.throwIfAborted();
    context.emit({ state: "connecting", mode: "stream" });
    await retireOrphanedPreview(context.runtime, context.signal);
    this.#lease = await acquireBrowserStream(context.runtime, this.handoff);

    if (this.#closed || context.signal.aborted) {
      await releaseBrowserStream(context.runtime, this.#lease);
      this.#lease = undefined;
      context.signal.throwIfAborted();

      return;
    }

    context.signal.addEventListener("abort", this.#abort, { once: true });
    const socket = new WebSocket(`ws://127.0.0.1:${this.#lease.port}/?pacing=ack&maxFps=${MAX_PREVIEW_FPS}`);
    this.#socket = socket;
    socket.binaryType = "arraybuffer";
    socket.addEventListener("message", (event: MessageEvent<string | ArrayBuffer | Blob>) => {
      void this.#message(event).catch((error) => this.#fail(error));
    });
    socket.addEventListener("close", () => {
      if (!this.#closed) this.#fail(new Error("Browser stream disconnected; reopen the preview"));
    });

    try {
      await this.#connect(socket);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  #connect(socket: WebSocket): Promise<void> {
    return new Promise((resolve, reject) => {
      // For a takeover the first status must confirm a live browser within the connection deadline.
      const readyEvent = this.handoff ? "message" : "open";

      const finish = (error?: Error) => {
        clearTimeout(timeout);
        socket.removeEventListener(readyEvent, opened);
        socket.removeEventListener("error", failed);
        socket.removeEventListener("close", failed);
        this.#context.signal.removeEventListener("abort", aborted);

        if (error) reject(error);
        else resolve();
      };

      const opened = () => finish();
      const failed = () => finish(new Error("Could not connect to the browser stream"));
      const aborted = () => finish(new Error("Browser preview stopped"));
      const timeout = setTimeout(() => finish(new Error("Browser stream connection timed out")), 8_000);
      socket.addEventListener(readyEvent, opened, { once: true });
      socket.addEventListener("error", failed, { once: true });
      socket.addEventListener("close", failed, { once: true });
      this.#context.signal.addEventListener("abort", aborted, { once: true });
    });
  }

  async #message(event: MessageEvent<string | ArrayBuffer | Blob>): Promise<void> {
    if (this.#closed) return;
    const started = performance.now();
    // Check the transport value before JSON parsing or allocating the decoded image.
    const text = streamText.parse(event.data);

    if (Buffer.byteLength(text) > MAX_STREAM_MESSAGE) throw new Error("Browser stream message exceeds its limit");
    const parsed = JSON.parse(text);
    const header = messageType.parse(parsed);

    if (this.handoff && !this.handoff.acquired && header.type !== "status")
      throw new Error("The browser stream did not confirm a live session.");

    switch (header.type) {
      case "frame": {
        if (this.#processing) throw new Error("Browser stream ignored frame pacing");
        this.#processing = true;
        const frame = frameMessage.parse(parsed);
        await this.#frame(frame);

        // Release the message and base64 payload before waiting on a potentially slow viewer.
        return this.#ack(frame.seq, started);
      }

      case "status": {
        const status = statusMessage.parse(parsed);
        this.#viewport.invalidate();

        if (status.connected && status.engine && status.engine !== "chrome")
          throw new Error("Live browser preview requires a Chrome session");

        if (this.handoff) {
          if (!status.connected) throw new Error("The browser disconnected. Reopen Browser Preview.");
          this.handoff.acquire();
          this.#metadata.browserHandoffId = this.handoff.id;
        }

        if (!status.connected) {
          this.#tabRevision++;
          this.#metadata = { ...initialStream, targetId: "", targets: [], title: "", url: "" };
        }

        this.#context.emit({
          ...this.#metadata,
          state: "ready",
          detail: status.connected ? "" : "Waiting for a page…",
        });
        break;
      }

      case "tabs":
        this.#tabs(tabsMessage.parse(parsed));
        break;
      case "url":
        this.#viewport.invalidate();
        this.#metadata.url = previewText(urlMessage.parse(parsed).url, 8192);
        this.#context.emit({ ...this.#metadata, state: "ready" });
        break;
      case "error":
        throw new Error(previewText(errorMessage.parse(parsed).message, 4096));
    }
  }

  async #ack(seq: number, started: number): Promise<void> {
    await this.#context.waitForCapacity(this.#pacing.signal, captureSample(started, "browser"));

    if (!this.#closed) this.#send({ type: "ack", seq });
    this.#processing = false;
  }

  async #frame(frame: z.infer<typeof frameMessage>): Promise<void> {
    const revision = this.#tabRevision;

    try {
      if (frame.data.length % 4) throw new Error("Browser stream returned invalid image encoding");
      const image = await jpegFrame(Buffer.from(frame.data, "base64"), "browser");

      if (revision !== this.#tabRevision || this.#closed) return;
      const viewport = await this.#viewport.measure(this.#context.runtime, frame, image);

      if (this.#closed || revision !== this.#tabRevision) return;
      this.#metadata.viewportWidth = viewport.width;
      this.#metadata.viewportHeight = viewport.height;
      this.#context.emit({ ...this.#metadata, ...image, state: "frame" }, () => revision === this.#tabRevision);
    } catch (error) {
      if (revision === this.#tabRevision) throw error;
    }
  }

  #tabs(message: z.infer<typeof tabsMessage>): void {
    const active = message.tabs.find((tab) => tab.active);

    if (this.#metadata.targetId && active?.tabId !== this.#metadata.targetId) {
      this.#tabRevision++;
      this.#metadata.viewportWidth = this.#metadata.viewportHeight = 0;
    }

    if (active?.tabId !== this.#metadata.targetId || active?.url !== this.#metadata.url) this.#viewport.invalidate();
    this.#metadata = {
      ...this.#metadata,
      targetId: active?.tabId ?? "",
      url: previewText(active?.url ?? "", 8192),
      title: previewText(active?.title ?? "", 4096),
      targets: message.tabs.map((tab) => ({
        id: tab.tabId,
        label: previewText(tab.title || tab.url || tab.tabId, 160),
        active: tab.active,
        canCloseTab: message.tabs.length > 1 && BROWSER_TAB_ID.test(tab.tabId),
      })),
    };
    this.#context.emit({ ...this.#metadata, state: "ready" });
  }

  #send(message: JsonValue): void {
    const socket = this.#socket;

    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("Browser stream is unavailable");

    if (socket.bufferedAmount > 256 * 1024) throw new Error("Browser input is arriving too quickly");
    socket.send(JSON.stringify(message));
  }

  async input(inputs: readonly AgentPreviewInput[], owner: string): Promise<void> {
    if (this.#closed || !this.#lease) throw new Error("Browser preview is closed");

    for (const input of inputs) {
      this.#context.signal.throwIfAborted();

      this.handoff?.observe(input);

      if (input.kind !== "release") this.#owners.add(owner);

      switch (input.kind) {
        case "pointer-move":
        case "pointer-down":
        case "pointer-up":
        case "wheel":
          this.#pointer(input, owner, this.#lease);
          break;
        case "key-down":
        case "key-up":
          this.#key(input, owner, this.#lease);
          break;
        case "text": {
          if (!this.#socket) throw new Error("Browser stream is unavailable");
          await sendBrowserText(this.#socket, input.text, this.#context.signal, (message) => this.#send(message));
          break;
        }

        case "login-text":
          if (!input.login) throw new Error("Choose a project login field");
          await previewLoginText(input.login, this.#context.runtime, this.#context.signal);
          break;

        case "return-browser": {
          if (!this.handoff?.acquired) throw new Error("Take control before returning the browser.");
          await this.release(owner);
          await this.handoff.returnControl(async () => {
            const status = streamStatus.parse(await this.#context.runtime.command(["stream", "status"]));

            const { runtime, signal } = this.#context;
            const command = browserCommand(runtime.executable, runtime.env, runtime.scope.session);

            if (!status.connected || !status.enabled || status.port !== this.#lease?.port) return false;

            try {
              const { document } = await assertPrivateFieldsClear(command, signal);

              return this.#socket?.readyState === WebSocket.OPEN && document;
            } catch {
              throw new PrivateReturnBlocked("Finish or clear private forms in every tab, then return control again.");
            }
          });

          return;
        }

        case "release":
          await this.release(owner);
          break;
        case "navigate":
        case "home":
        case "back":
        case "forward":
        case "reload":
        case "resize":
        case "tab":
        case "close-tab":
          // Ordered with the agent's browser calls: a capture must not see a page change mid-way.
          await serializeAgentTool(browserSessionQueue(this.#context.runtime.scope.session), () =>
            this.#command(input),
          );
          break;
        default:
          throw new Error("Unsupported browser preview input");
      }
    }
  }

  #pointer(input: AgentPreviewInput, owner: string, lease: BrowserLease): void {
    const { viewportWidth: width, viewportHeight: height } = this.#metadata;

    if (!width || !height) throw new Error("Wait for a browser frame before using the pointer");
    const held = heldInput(lease, owner);
    held.x = Math.max(0, Math.min(width - 1, input.x * width));
    held.y = Math.max(0, Math.min(height - 1, input.y * height));

    let button =
      input.kind === "pointer-move" ? mouseButton(held.buttons.values().next().value ?? -1) : mouseButton(input.button);

    if (input.kind === "pointer-down") {
      held.buttons.add(input.button);
      const previous = held.click;
      const at = Date.now();

      const consecutive =
        previous &&
        previous.button === input.button &&
        at - previous.at <= 400 &&
        Math.hypot(held.x - previous.x, held.y - previous.y) <= 5;

      held.click = {
        button: input.button,
        x: held.x,
        y: held.y,
        at,
        count: consecutive ? (previous.count % 3) + 1 : 1,
      };
    }

    if (input.kind === "pointer-up") {
      if (!held.buttons.delete(input.button) || buttonHeldElsewhere(lease, owner, input.button)) return;
    }

    if (input.kind === "wheel") button = "none";
    this.#send({
      type: "input_mouse",
      eventType: Match.value(input.kind).pipe(
        Match.when("pointer-down", () => "mousePressed"),
        Match.when("pointer-up", () => "mouseReleased"),
        Match.when("wheel", () => "mouseWheel"),
        Match.orElse(() => "mouseMoved"),
      ),
      x: held.x,
      y: held.y,
      button,
      modifiers: input.modifiers,
      clickCount: input.kind === "pointer-down" || input.kind === "pointer-up" ? (held.click?.count ?? 1) : 0,
      deltaX: input.deltaX,
      deltaY: input.deltaY,
    });
  }

  #key(input: AgentPreviewInput, owner: string, lease: BrowserLease): void {
    const held = heldInput(lease, owner);
    const key = input.code || input.key;

    if (input.kind === "key-down") held.keys.set(key, input);
    else if (!held.keys.delete(key) || keyHeldElsewhere(lease, owner, key)) return;
    this.#send(keyboardMessage(input, input.kind === "key-down" ? "keyDown" : "keyUp"));
  }

  async #command(input: AgentPreviewInput): Promise<void> {
    const runtime = this.#context.runtime;
    this.#viewport.invalidate();

    if (input.kind === "resize") {
      const dimensions = z
        .object({ width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192) })
        .parse(input);

      await runtime.command(["set", "viewport", String(dimensions.width), String(dimensions.height)]);
    } else if (input.kind === "navigate" || input.kind === "home") {
      const url = input.kind === "home" ? "about:blank" : input.text;

      if (url !== "about:blank" && !["http:", "https:"].includes(new URL(url).protocol))
        throw new Error("Choose an HTTP or HTTPS preview URL");
      await runtime.command(["open", url]);
    } else if (input.kind === "close-tab") {
      const target = this.#metadata.targets?.find((entry) => entry.id === input.text);

      if (target?.canCloseTab) await closeBrowserTab(runtime, input.text);
    } else if (input.kind === "tab") {
      const tabId = z.string().min(1).max(128).parse(input.text);
      const target = this.#metadata.targets?.find((entry) => entry.id === tabId);

      if (!target) throw new Error("Choose an open browser tab");

      if (target.id === this.#metadata.targetId) return;
      await runtime.command(["tab", tabId]);
    } else await runtime.command([input.kind]);
  }

  async release(owner: string): Promise<void> {
    const lease = this.#lease;
    const held = lease?.held.get(owner);
    this.#owners.delete(owner);

    if (!lease || !held) return;
    lease.held.delete(owner);

    if (this.#socket?.readyState !== WebSocket.OPEN) return;

    for (const button of held.buttons) {
      if (!buttonHeldElsewhere(lease, owner, button))
        this.#send({
          type: "input_mouse",
          eventType: "mouseReleased",
          x: held.x,
          y: held.y,
          button: mouseButton(button),
          clickCount: 1,
        });
    }

    for (const [key, input] of held.keys) {
      if (!keyHeldElsewhere(lease, owner, key)) this.#send(keyboardMessage({ ...input, modifiers: 0 }, "keyUp"));
    }
  }

  #fail(error: Error): void {
    if (this.#closed) return;
    this.#context.emit({
      state: "error",
      mode: "stream",
      detail: previewText(this.#context.runtime.redact(error.message), 4096),
    });
    void this.close().catch(() => undefined);
  }

  close(): Promise<void> {
    this.#closing ??= this.#close();

    return this.#closing;
  }

  async #close(): Promise<void> {
    this.#closed = true;
    this.#pacing.abort();
    this.#context.signal.removeEventListener("abort", this.#abort);

    try {
      for (const owner of this.#owners) await this.release(owner).catch(() => undefined);
    } finally {
      this.#socket?.close();
      const lease = this.#lease;
      this.#lease = undefined;

      if (lease) await releaseBrowserStream(this.#context.runtime, lease);
    }
  }
}

export const browserPreview = (context: PacedPreviewContext, handoff?: BrowserHandoff): PreviewBackend =>
  new BrowserPreview(context, handoff);
