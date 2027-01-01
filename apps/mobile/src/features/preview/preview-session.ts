import { create } from "@bufbuild/protobuf";
import { base64Encode } from "@bufbuild/protobuf/wire";
import {
  AgentPreviewInputSchema,
  AgentTool,
  ui,
  type AgentPreviewEvent,
  type AgentPreviewInput,
  type AgentPreviewTarget,
  type RunAgentTool,
} from "@canopy/contracts";
import type { mobileClient } from "../../api/client";
import { previewAcknowledgements } from "./preview-ack";
import { PreviewInputQueue } from "./preview-input";
import {
  BROWSER_MASKS_LOST,
  BROWSER_RESET_NOTICE,
  CLOSE_TAB_FAILED,
  confirmDevicePreview,
} from "@canopy/domain/agent-tool-settings";

type PreviewApi = Pick<
  ReturnType<typeof mobileClient>["api"],
  "watchAgentPreview" | "sendAgentPreviewInput" | "ackAgentPreview"
>;

export type PreviewFrame = Pick<
  AgentPreviewEvent,
  "previewId" | "targetId" | "frameId" | "width" | "height" | "viewportWidth" | "viewportHeight" | "mode" | "cursor"
> & { firstFrameId: bigint };

export interface FrameImage {
  frame: PreviewFrame;
  uri: string;
}

export function validPreviewImage(event: AgentPreviewEvent) {
  return (
    event.data.byteLength > 0 &&
    event.data.byteLength <= 2 * 1024 * 1024 &&
    ["image/png", "image/jpeg"].includes(event.mimeType) &&
    event.width > 0 &&
    event.height > 0 &&
    event.width <= 8192 &&
    event.height <= 8192
  );
}

export function previewImageUri(event: AgentPreviewEvent) {
  return `data:${event.mimeType};base64,${base64Encode(event.data)}`;
}

export type PreviewReportFrame = FrameImage & { controller: AbortController };

export interface PreviewSnapshot {
  canReport?: boolean;
  report?: PreviewReportFrame | undefined;
  state: string;
  detail: string;
  notice: string;
  masksLost?: boolean;
  frame?: PreviewFrame | undefined;
  uri?: string | undefined;
  targets: AgentPreviewTarget[];
  targetId: string;
  url: string;
  title: string;
}

export function emptyPreview(state = "idle"): PreviewSnapshot {
  return { state, detail: "", notice: "", targets: [], targetId: "", url: "", title: "" };
}

/** A single foreground subscription; no frame history, automatic reconnect, or input replay. */
export class NativePreviewSession {
  #snapshot = emptyPreview("connecting");
  #controller = new AbortController();
  #previewId = "";
  #queue: PreviewInputQueue;
  readonly #acknowledge;
  #retryAck: (() => void) | undefined;
  #handoffTimer: ReturnType<typeof setTimeout> | undefined;
  #returnSent = false;
  #painted: FrameImage | undefined;
  #waiting: AgentPreviewEvent | undefined;
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly api: PreviewApi,
    private readonly threadId: string,
    private readonly scope: RunAgentTool,
    private readonly changed: (snapshot: PreviewSnapshot) => void,
    private readonly device: Partial<
      Pick<ui.WatchAgentPreviewRequest, "remoteDevice" | "deviceWorkerId" | "deviceLeaseId">
    > = {},
    private readonly handoffId = "",
  ) {
    this.#acknowledge = previewAcknowledgements(api, threadId, this.#controller.signal, (retry) => {
      // A successful return closes the watch and can race the last ACK. Only a blocked return needs it again.
      if (this.#returnSent) this.#retryAck = retry;
      else this.#fail();
    });
    this.#queue = new PreviewInputQueue(
      async (inputs) => {
        if (this.#controller.signal.aborted || !this.#previewId) return;

        if (inputs[0]?.kind === "return-browser") this.#returnSent = true;
        await this.api.sendAgentPreviewInput(
          { threadId: this.threadId, previewId: this.#previewId, inputs },
          { signal: this.#controller.signal, timeoutMs: 15_000 },
        );
      },
      (detail) => this.#fail(detail),
    );
  }

  async start(): Promise<void> {
    this.changed(this.#snapshot);

    try {
      const request = create(ui.WatchAgentPreviewRequestSchema, {
        threadId: this.threadId,
        scope: this.scope,
        clientAck: true,
        browserHandoffId: this.handoffId,
        ...this.device,
      });

      if (this.handoffId) this.#handoffTimer = setTimeout(() => this.#fail(), 30_000);
      const confirmed = confirmDevicePreview(request);

      for await (const event of this.api.watchAgentPreview(request, {
        signal: this.#controller.signal,
        timeoutMs: 0,
      })) {
        if (this.#controller.signal.aborted) break;

        if (!confirmed(event)) {
          this.#fail("The preview could not confirm the device. Update Canopy and retry.");

          return;
        }

        if (this.handoffId) {
          if (!this.#controlled(event)) continue;
        } else if (event.browserHandoffId || event.browserReturned || event.state === "return-blocked") {
          this.#fail();

          return;
        }

        this.#receive(event);

        // The native renderer keeps only the newest waiting image. Overlap its decode with the next transfer.
        if (event.state === "frame" && !this.#waiting) this.#acknowledge(event);
      }

      if (!this.#controller.signal.aborted) this.#fail();
    } catch {
      if (!this.#controller.signal.aborted) this.#fail();
    }
  }

  // Only live events carrying the exact proof can expose pixels or enable input.
  #controlled(event: AgentPreviewEvent): boolean {
    if (event.state === "connecting" && !event.data.length && !this.#previewId && !event.browserHandoffId) return false;

    if (
      !event.previewId ||
      event.browserHandoffId !== this.handoffId ||
      (this.#previewId && event.previewId !== this.#previewId)
    ) {
      this.#fail();

      return false;
    }

    if (event.state === "return-blocked" && this.#returnSent && !event.browserReturned && !event.data.length) {
      clearTimeout(this.#handoffTimer);
      clearTimeout(this.#noticeTimer);
      this.#returnSent = false;
      this.#retryAck?.();
      this.#retryAck = undefined;
      const masksLost = event.detail === BROWSER_MASKS_LOST;
      this.#snapshot = {
        ...this.#snapshot,
        state: this.#snapshot.frame ? "frame" : "ready",
        masksLost,
        notice: masksLost
          ? BROWSER_RESET_NOTICE
          : "Canopy couldn’t verify that private fields are clear. Finish or clear private forms in every tab, then try again.",
      };
      this.changed(this.#snapshot);

      return false;
    }

    if (event.state === "closed" && event.browserReturned && this.#returnSent) {
      this.stop();
      this.#snapshot = emptyPreview("returned");
      this.changed(this.#snapshot);

      return false;
    }

    if (event.state === "connecting" && !event.data.length && !this.#previewId) return false;

    if (event.browserReturned || (event.state !== "ready" && event.state !== "frame")) {
      this.#fail();

      return false;
    }

    if (this.#snapshot.state !== "returning") clearTimeout(this.#handoffTimer);

    return true;
  }

  returnBrowser(): void {
    if (!this.handoffId || !this.#previewId || !["ready", "frame"].includes(this.#snapshot.state)) return;
    this.#snapshot = { ...this.#snapshot, state: "returning", notice: "" };
    this.changed(this.#snapshot);
    this.#handoffTimer = setTimeout(() => this.#fail(), 20_000);
    this.#queue.push(create(AgentPreviewInputSchema, { kind: "return-browser" }));
  }

  painted(image: FrameImage): void {
    if (this.handoffId) return;
    const current = this.#snapshot.frame;

    if (
      !current ||
      this.#snapshot.report ||
      image.frame.previewId !== current.previewId ||
      image.frame.firstFrameId !== current.firstFrameId
    )
      return;
    this.#painted = image;

    if (this.#snapshot.canReport) return;
    this.#snapshot = { ...this.#snapshot, canReport: true };
    this.changed(this.#snapshot);
  }

  startReport(): void {
    if (this.handoffId || !this.#painted || this.#snapshot.report || !this.#snapshot.canReport) return;
    const report = { ...this.#painted, controller: new AbortController() };
    this.#snapshot = { ...this.#snapshot, report };
    this.changed(this.#snapshot);
  }

  cancelReport(): void {
    if (!this.#snapshot.report) return;
    const waiting = this.#waiting;
    this.#snapshot = { ...this.#snapshot };
    this.#forgetImage(this.#snapshot);

    if (waiting) this.#setFrame(this.#snapshot, waiting);
    this.changed(this.#snapshot);
  }

  #forgetImage(snapshot: PreviewSnapshot) {
    if (this.#waiting) this.#acknowledge(this.#waiting);
    this.#painted = undefined;
    this.#waiting = undefined;
    snapshot.report?.controller.abort();
    snapshot.report = undefined;
    snapshot.canReport = false;
  }

  input(input: AgentPreviewInput): void {
    if (this.#snapshot.report || input.kind === "return-browser") return;

    if (this.#snapshot.state === "ready" || this.#snapshot.state === "frame") this.#queue.push(input);
  }

  #receive(event: AgentPreviewEvent): void {
    this.#previewId = event.previewId;

    if (event.state === "closed" || event.state === "error") {
      this.#fail(event.detail || "The preview closed. Retry to reconnect.");

      return;
    }

    const snapshot = { ...this.#snapshot, state: event.state, detail: this.handoffId ? "" : event.detail };

    if (event.state === "ready" || event.state === "frame") {
      // A Browser frame can arrive before the first tabs message gives the page an ID.
      const browser = this.scope.tool === AgentTool.BROWSER;
      const changedTarget = snapshot.targetId !== event.targetId && (!browser || Boolean(snapshot.targetId));

      if (
        changedTarget ||
        (event.state === "ready" && !event.targetId && !browser) ||
        (snapshot.frame && snapshot.frame.previewId !== event.previewId)
      ) {
        this.#forgetImage(snapshot);
        snapshot.frame = undefined;
        snapshot.uri = undefined;
      }

      if (event.detail && (!this.handoffId || (event.detail === CLOSE_TAB_FAILED && !snapshot.masksLost))) {
        clearTimeout(this.#noticeTimer);
        snapshot.notice = event.detail;
        this.#noticeTimer = setTimeout(() => {
          this.#snapshot = { ...this.#snapshot, notice: "" };
          this.changed(this.#snapshot);
        }, 4_000);
      }

      snapshot.targets = event.targets;
      snapshot.targetId = event.targetId;
      snapshot.url = event.url;
      snapshot.title = event.title;
    } else if (snapshot.report) {
      this.#forgetImage(snapshot);
      snapshot.frame = undefined;
      snapshot.uri = undefined;
    }

    if (event.data.byteLength) {
      if (!validPreviewImage(event)) {
        this.#fail("Could not display the preview image. Retry to reconnect.");

        return;
      }

      // Keep consuming the watch for revocations and target changes, without decoding frames under the editor.
      if (snapshot.report) {
        this.#waiting = event;
        this.#snapshot = snapshot;

        return;
      }

      this.#setFrame(snapshot, event);
    }

    // Keep the latest tab and frame in case return is blocked, without enabling input while waiting.
    if (this.#snapshot.state === "returning") {
      this.#snapshot = { ...snapshot, state: "returning" };

      return;
    }

    this.#snapshot = snapshot;
    this.changed(snapshot);
  }

  #setFrame(snapshot: PreviewSnapshot, event: AgentPreviewEvent) {
    const { previewId, targetId, frameId, width, height, viewportWidth, viewportHeight, mode, cursor } = event;
    snapshot.frame = {
      previewId,
      targetId,
      frameId,
      width,
      height,
      viewportWidth,
      viewportHeight,
      mode,
      cursor,
      firstFrameId: snapshot.frame?.firstFrameId ?? frameId,
    };
    snapshot.uri = previewImageUri(event);
  }

  imageFailed(frame: PreviewFrame): void {
    if (this.#snapshot.frame === frame) this.#fail("Could not display the preview image. Retry to reconnect.");
  }

  #release(): void {
    const previewId = this.#previewId;

    if (!previewId) return;
    this.#previewId = "";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2_000);
    void this.api
      .sendAgentPreviewInput(
        { threadId: this.threadId, previewId, inputs: [create(AgentPreviewInputSchema, { kind: "release" })] },
        { signal: controller.signal, timeoutMs: 2_000 },
      )
      .catch(() => {})
      .finally(() => clearTimeout(timer));
  }

  #fail(detail = "Check the connection, then retry."): void {
    if (this.#controller.signal.aborted) return;
    this.stop();
    this.#snapshot = { ...this.#snapshot, state: "error", detail: this.handoffId ? "" : detail };
    this.changed(this.#snapshot);
  }

  stop(): void {
    clearTimeout(this.#noticeTimer);
    clearTimeout(this.#handoffTimer);
    this.#queue.dispose();

    if (!this.handoffId) this.#release();
    this.#controller.abort();
    this.#forgetImage({ ...this.#snapshot });
    this.#snapshot = emptyPreview();
  }
}
