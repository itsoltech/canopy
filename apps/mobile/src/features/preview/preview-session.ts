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
import { PreviewInputQueue } from "./preview-input";
import { confirmDevicePreview } from "@canopy/domain/agent-tool-settings";

type PreviewApi = Pick<ReturnType<typeof mobileClient>["api"], "watchAgentPreview" | "sendAgentPreviewInput">;

export type PreviewFrame = Pick<
  AgentPreviewEvent,
  "previewId" | "targetId" | "frameId" | "width" | "height" | "viewportWidth" | "viewportHeight" | "mode" | "cursor"
> & { firstFrameId: bigint };

export interface FrameImage {
  frame: PreviewFrame;
  uri: string;
}

export type PreviewReportFrame = FrameImage & { controller: AbortController };

export interface PreviewSnapshot {
  canReport?: boolean;
  report?: PreviewReportFrame | undefined;
  state: string;
  detail: string;
  notice: string;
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
  ) {
    this.#queue = new PreviewInputQueue(
      async (inputs) => {
        if (this.#controller.signal.aborted || !this.#previewId) return;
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
        maxFps: 5,
        ...this.device,
      });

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

        this.#receive(event);
      }

      if (!this.#controller.signal.aborted) this.#fail();
    } catch {
      if (!this.#controller.signal.aborted) this.#fail();
    }
  }

  painted(image: FrameImage): void {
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
    if (!this.#painted || this.#snapshot.report || !this.#snapshot.canReport) return;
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
    this.#painted = undefined;
    this.#waiting = undefined;
    snapshot.report?.controller.abort();
    snapshot.report = undefined;
    snapshot.canReport = false;
  }

  input(input: AgentPreviewInput): void {
    if (this.#snapshot.report) return;

    if (this.#snapshot.state === "ready" || this.#snapshot.state === "frame") this.#queue.push(input);
  }

  #receive(event: AgentPreviewEvent): void {
    this.#previewId = event.previewId;

    if (event.state === "closed" || event.state === "error") {
      this.#fail(event.detail || "The preview closed. Retry to reconnect.");

      return;
    }

    const snapshot = { ...this.#snapshot, state: event.state, detail: event.detail };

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

      if (event.detail) {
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
      if (
        event.data.byteLength > 2 * 1024 * 1024 ||
        !["image/png", "image/jpeg"].includes(event.mimeType) ||
        !event.width ||
        !event.height ||
        event.width > 8192 ||
        event.height > 8192
      ) {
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
    snapshot.uri = `data:${event.mimeType};base64,${base64Encode(event.data)}`;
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
    this.#snapshot = { ...this.#snapshot, state: "error", detail };
    this.changed(this.#snapshot);
  }

  stop(): void {
    clearTimeout(this.#noticeTimer);
    this.#queue.dispose();
    this.#release();
    this.#controller.abort();
    this.#snapshot = { ...this.#snapshot, state: "idle", notice: "", frame: undefined, uri: undefined };
    this.#forgetImage(this.#snapshot);
  }
}
