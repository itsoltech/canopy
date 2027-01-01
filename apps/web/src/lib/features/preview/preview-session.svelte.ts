import { create, equals } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AgentPreviewInputSchema,
  AgentPreviewTargetSchema,
  AgentTool,
  ui,
  type AgentPreviewEvent,
  type AgentPreviewInput,
  type AgentPreviewTarget,
  type RunAgentTool,
} from "@canopy/contracts";
import { paceBotPreviewAcks } from "@canopy/client-state/thread-preview-activity";
import { retryDelay } from "@canopy/client-state/connection-recovery";
import { BROWSER_MASKS_LOST } from "@canopy/domain/agent-tool-settings";
import { HttpError } from "#lib/shared/http.ts";
import { PreviewInputQueue } from "./preview-input.ts";
import { PreviewImages } from "./preview-images.svelte.ts";
import { acknowledgePreviewFrame, previewScope, sendAgentPreviewInput, watchAgentPreview } from "./preview-client.ts";

function transient(cause: unknown): boolean {
  if (cause instanceof ConnectError) return [Code.Unavailable, Code.DeadlineExceeded].includes(cause.code);

  if (cause instanceof HttpError) return [408, 502, 503, 504].includes(cause.status);

  return cause instanceof TypeError || (cause instanceof DOMException && cause.name === "TimeoutError");
}

/** One visible preview only. Streams, frames and pending input are discarded together when its scope changes. */
export class PreviewSession {
  constructor(
    private readonly onBrowserAcquired?: () => void,
    private readonly enlarged?: () => boolean,
  ) {}

  state = $state("idle");
  #returnState = $state<"idle" | "returning" | "blocked" | "lost">("idle");
  readonly returning = $derived(this.#returnState === "returning");
  readonly masksLost = $derived(this.#returnState === "lost");
  readonly returnBlocked = $derived(this.#returnState === "blocked" || this.masksLost);
  controlled = $state(false);
  detail = $state("");
  notice = $state("");
  previewId = $state("");
  url = $state("");
  title = $state("");
  mode = $state("");
  targetId = $state("");
  targets = $state.raw<AgentPreviewTarget[]>([]);
  // Pass only the IDs so a pending ACK cannot keep the image bytes alive.
  readonly images = new PreviewImages((event) => void this.#acknowledge?.(event.previewId, event.frameId));
  get frame(): AgentPreviewEvent | undefined {
    return this.images.frame;
  }
  #queue: PreviewInputQueue | undefined;
  #stop: (() => void) | undefined;
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  #acknowledge: ((previewId: string, frameId: bigint) => void) | undefined;
  #fail: (() => void) | undefined;

  setNotice(detail: string): void {
    clearTimeout(this.#noticeTimer);
    this.notice = detail;
    this.#noticeTimer = detail
      ? setTimeout(() => {
          this.notice = "";
          this.#noticeTimer = undefined;
        }, 4_000)
      : undefined;
  }

  input(input: AgentPreviewInput): void {
    if (this.returning || input.kind === "return-browser") return;

    if (this.state === "ready" || this.state === "frame") this.#queue?.push(input);
  }

  returnBrowser(): void {
    if (!this.controlled || this.returning || !this.#queue) return;
    this.#returnState = "returning";
    this.#queue.push(create(AgentPreviewInputSchema, { kind: "return-browser" }));
  }

  painted(frame: AgentPreviewEvent): void {
    this.images.painted(frame);
  }

  frameError(frame: AgentPreviewEvent): void {
    if (frame.previewId === this.previewId && frame.frameId === this.frame?.frameId) this.#fail?.();
  }

  #receive(event: AgentPreviewEvent, tool: AgentTool): void {
    this.previewId = event.previewId;
    this.state = event.state;
    this.detail = event.detail;

    if (event.state === "ready" || event.state === "frame") {
      if (
        event.state === "ready" &&
        (tool === AgentTool.BROWSER
          ? Boolean(this.targetId && this.targetId !== event.targetId)
          : !event.targetId || this.targetId !== event.targetId)
      ) {
        // Browsers can name the initial tab after its only frame arrives.
        // A known target can disappear before its in-flight image decodes. Consume that obsolete
        // frame too, otherwise the worker cannot send the first frame of the replacement target.
        this.images.invalidate();
      }

      if (event.detail) this.setNotice(event.detail);
      this.url = event.url;
      this.title = event.title;
      this.mode = event.mode;

      if (
        this.targets.length !== event.targets.length ||
        event.targets.some((entry, i) => {
          const previous = this.targets[i];

          return !previous || !equals(AgentPreviewTargetSchema, entry, previous);
        })
      )
        this.targets = event.targets;
      this.targetId = event.targetId;
    }

    if (event.state === "frame" && event.data.length) this.images.receive(event);
  }

  #reset(state: string, detail = ""): void {
    this.#returnState = "idle";
    this.controlled = false;
    this.state = state;
    this.detail = detail;
    this.setNotice("");
    this.previewId = "";
    this.url = "";
    this.title = "";
    this.mode = "";
    this.targetId = "";
    this.targets = [];
    this.images.clear();
  }

  connect(
    threadId: string,
    scope: RunAgentTool,
    options: Partial<
      Pick<
        ui.WatchAgentPreviewRequest,
        "maxFps" | "followAgent" | "deviceWorkerId" | "deviceLeaseId" | "remoteDevice" | "browserHandoffId"
      >
    > = {},
  ): () => void {
    const request = create(ui.WatchAgentPreviewRequestSchema, {
      threadId,
      scope,
      clientAck: true,
      // Let the serving gateway choose its client-ACK limit. Older gateways reject rates above 20.
      ...options,
    });

    return this.#connect(request, scope.tool);
  }

  connectBot(botId: string, botTurnId: string, tool: AgentTool): () => void {
    const request = create(ui.WatchAgentPreviewRequestSchema, { botId, botTurnId, maxFps: 1 });

    return this.#connect(request, tool);
  }

  #connect(initial: ui.WatchAgentPreviewRequest, tool: AgentTool): () => void {
    this.#stop?.();
    this.#reset("connecting");
    let request = initial;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout>;
    let cancel: () => void;

    const start = () => {
      cancel = this.#watch(request, tool, (cause, liveSince) => {
        // A catalog can become a lease while open. A replacement watch must still address that exact device.
        const needsLease = request.remoteDevice && !request.deviceLeaseId && Boolean(this.previewId);
        const bound = needsLease && this.targets.find((entry) => entry.id === this.targetId && entry.deviceLeaseId);
        cancel();

        if (request.browserHandoffId) {
          this.#reset(
            "error",
            this.returning
              ? "Canopy couldn’t confirm the return. Check the request or reopen Browser Preview."
              : cause instanceof ConnectError && cause.code === Code.Unimplemented
                ? "Canopy couldn’t confirm control. Update the gateway and worker, then try again."
                : "Browser control is unavailable. Check the request, worker and connection, then try again.",
          );

          return;
        }

        if (liveSince !== undefined && Date.now() - liveSince >= 10_000) retries = 0;

        if (transient(cause) && retries < 3 && (!needsLease || bound)) {
          if (bound)
            request = create(ui.WatchAgentPreviewRequestSchema, {
              ...request,
              scope: previewScope(AgentTool.DEVICE, bound),
              deviceWorkerId: bound.deviceWorkerId,
              deviceLeaseId: bound.deviceLeaseId,
            });
          this.#reset("reconnecting");
          timer = setTimeout(start, retryDelay(retries++));
        } else if (cause instanceof ConnectError && cause.code === Code.Unimplemented && request.followAgent) {
          this.#reset("unconfirmed", "Update the gateway and worker to follow the agent’s view.");
        } else if (cause instanceof ConnectError && cause.code === Code.Unimplemented && request.remoteDevice) {
          this.#reset("error", "Update Canopy on both workers and the gateway, then retry.");
        } else {
          this.#reset(
            "error",
            cause instanceof Error && !transient(cause) ? cause.message : "Check the connection, then retry.",
          );
        }
      });
    };

    const stop = () => {
      if (this.#stop !== stop) return;
      this.#stop = undefined;
      clearTimeout(timer);
      cancel();
      this.#reset("idle");
    };

    this.#stop = stop;
    start();

    return stop;
  }

  #watch(
    request: ui.WatchAgentPreviewRequest,
    tool: AgentTool,
    interrupted: (cause: unknown, liveSince?: number) => void,
  ): () => void {
    const { threadId } = request;
    const controller = new AbortController();
    const { signal } = controller;
    let usedInput = false;
    let returnSent = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let liveSince: number | undefined;
    let received = 0n;
    let acknowledged = 0n;

    const fail = (cause: unknown) => {
      if (!signal.aborted) interrupted(cause, liveSince);
    };

    if (request.browserHandoffId) timeout = setTimeout(() => fail(new Error("Browser control timed out")), 20_000);

    const queue = new PreviewInputQueue(
      async (inputs) => {
        if (signal.aborted || !this.previewId) return;

        const returning = inputs[0]?.kind === "return-browser";

        if (returning) {
          returnSent = true;
          timeout = setTimeout(() => fail(new Error("Browser return timed out")), 15_000);
        }

        usedInput = true;
        await sendAgentPreviewInput(threadId, this.previewId, inputs, signal).catch((cause) => {
          // A blocked response on the stream may arrive before the POST finishes.
          if (!returning || returnSent) fail(cause);
        });
      },
      () => fail(new Error("Input could not keep up. Retry the preview to continue.")),
    );

    this.#queue = request.botId ? undefined : queue;
    this.#fail = () => fail(new Error("Could not display the preview image. Retry to reconnect."));

    const acknowledge = async (previewId: string, frameId: bigint) => {
      if (signal.aborted || previewId !== this.previewId || frameId <= acknowledged) return;
      acknowledged = frameId;

      // A newer frame proves this ACK arrived even if its POST response was lost.
      // Otherwise the gateway accepts a duplicate, so retry once without restarting the watch.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await acknowledgePreviewFrame(threadId, previewId, frameId, signal);

          return;
        } catch (cause) {
          const retryable = transient(cause);

          const obsolete = received > frameId && (retryable || (cause instanceof HttpError && cause.status === 400));

          if (signal.aborted || obsolete || returnSent) return;

          if (attempt || !retryable) {
            fail(cause);

            return;
          }
        }
      }
    };

    const send = (id: string, frame: bigint) => void acknowledge(id, frame);
    const enlarged = this.enlarged;

    if (!request.clientAck) this.#acknowledge = undefined;
    else if (enlarged && !request.maxFps) {
      const paced = paceBotPreviewAcks(signal, 15, send);
      this.#acknowledge = (id, frame) => paced(id, frame, enlarged());
    } else this.#acknowledge = send;

    void watchAgentPreview(
      request,
      (event) => {
        if (signal.aborted) return;

        if (request.browserHandoffId) {
          if (event.state === "return-blocked") {
            if (!returnSent) return;

            // This resolves just the return attempt. Keep the active tab, frame and input queue.
            clearTimeout(timeout);
            returnSent = false;
            this.#returnState = event.detail === BROWSER_MASKS_LOST ? "lost" : "blocked";

            return;
          }

          if (event.state === "closed" && event.browserReturned && returnSent && event.previewId === this.previewId) {
            this.#stop?.();
            this.#reset("returned");

            return;
          }

          if (event.state === "connecting") return;

          if (!returnSent) clearTimeout(timeout);

          // A disconnect may follow the acquisition in the same SSE chunk, before the next render.
          if (!this.controlled && (event.state === "ready" || event.state === "frame")) {
            this.controlled = true;
            this.onBrowserAcquired?.();
          }
        }

        if (event.state === "closed" || event.state === "error") {
          fail(new Error(event.detail || "The preview closed. Retry to reconnect."));

          return;
        }

        if (event.state === "ready" || event.state === "frame") liveSince ??= Date.now();

        if (event.state === "frame") received = event.frameId;
        this.#receive(event, tool);
      },
      signal,
    )
      .then(() => fail(new ConnectError("The preview connection was interrupted.", Code.Unavailable)))
      .catch(fail);

    return () => {
      if (signal.aborted) return;
      clearTimeout(timeout);
      controller.abort();
      queue.dispose();
      this.#queue = undefined;
      this.#acknowledge = undefined;
      this.#fail = undefined;

      if (usedInput && this.previewId && !request.browserHandoffId)
        void sendAgentPreviewInput(
          threadId,
          this.previewId,
          [create(AgentPreviewInputSchema, { kind: "release" })],
          AbortSignal.timeout(2_000),
        ).catch(() => {});
    };
  }
}
