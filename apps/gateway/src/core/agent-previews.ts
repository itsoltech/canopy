import { detachDatabaseScope } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { ui, AgentTool, type AgentPreviewEvent } from "@canopy/contracts";
import { AGENT_PREVIEW_FOLLOW_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { coreSettings } from "./core-settings.ts";
import { coreState } from "./core-context.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";
import { agentPreviewScope, validatePreviewInputs, validPreviewEvent } from "./agent-preview-validation.ts";
import { AgentPreviewMailbox } from "./agent-preview-mailbox.ts";
import { resolvePreviewLogins } from "./agent-preview-logins.ts";
import type { GatewayCore } from "./core.ts";
import {
  authorizePreviewRoute,
  devicePreviewEvent,
  resolvePreviewRoute,
  type PreviewRoute,
} from "./agent-preview-routing.ts";

interface Preview extends PreviewRoute {
  readonly id: string;
  readonly threadId: string;
  readonly tool: AgentTool;
  readonly mailbox: AgentPreviewMailbox;
  readonly signal: AbortSignal;
  readonly abort: () => void;
  readonly clientAck: boolean;
  readonly followAgent: boolean;
  timer?: Timer;
  stopped: boolean;
  terminal: boolean;
  checking: boolean;
  seen: bigint;
  delivered: bigint;
  acknowledged: bigint;
  inputTokens: number;
  inputTime: number;
}

/** Human-controlled previews use only the exact live link; no command, journal or replay state. */
export class AgentPreviews {
  readonly #sessions = new Map<string, Preview>();
  #opening = 0;

  constructor(readonly core: GatewayCore) {}

  stopDevice(threadId: string): void {
    for (const preview of this.#sessions.values()) {
      if (preview.threadId === threadId && preview.tool === AgentTool.DEVICE)
        this.#stop(
          preview,
          new ConnectError("The device reservation changed. Reopen Preview.", Code.FailedPrecondition),
        );
    }
  }

  async #authorize(preview: Preview) {
    await authorizePreviewRoute(this.core, preview.threadId, preview.tool, preview);

    if (preview.stopped || this.#sessions.get(preview.id) !== preview)
      throw new ConnectError("Preview unavailable. Reopen it to continue.", Code.NotFound);
  }

  async *watch(request: ui.WatchAgentPreviewRequest, signal: AbortSignal): AsyncIterable<AgentPreviewEvent> {
    const scope = agentPreviewScope(request);

    if (this.#sessions.size + this.#opening >= 64)
      throw new ConnectError("Close an unused preview and try again", Code.ResourceExhausted);
    let route: PreviewRoute | undefined;
    this.#opening++;

    try {
      route = yield* resolvePreviewRoute(this.core, request, scope, signal);
    } catch (cause) {
      if (signal.aborted) return;
      throw cause;
    } finally {
      this.#opening--;
    }

    if (!route || signal.aborted) return;
    const { worker, device } = route;

    if (request.followAgent && !worker.hello.capabilities.includes(AGENT_PREVIEW_FOLLOW_CAPABILITY))
      throw new ConnectError("Update this worker to follow the agent's window", Code.Unimplemented);
    const settings = await coreSettings(this.core, (s) => s.user(this.core[coreState].options.userId));
    await authorizePreviewRoute(this.core, request.threadId, scope.tool, route);

    if (signal.aborted) return;

    if (device) {
      scope.platform = device.platform;
      scope.deviceId = device.deviceId;
    }

    if (this.#sessions.size >= 64 || worker.previewWatches.size >= 4)
      throw new ConnectError("Close an unused preview and try again", Code.ResourceExhausted);
    const id = crypto.randomUUID();

    const preview: Preview = {
      id,
      threadId: request.threadId,
      tool: scope.tool,
      ...route,
      signal,
      mailbox: new AgentPreviewMailbox(),
      abort: () => this.#stop(preview),
      clientAck: request.clientAck,
      followAgent: request.followAgent,
      stopped: false,
      terminal: false,
      checking: false,
      seen: 0n,
      delivered: 0n,
      acknowledged: 0n,
      inputTokens: 256,
      inputTime: Date.now(),
    };

    this.#sessions.set(id, preview);
    worker.previewWatches.set(id, (event) => this.#receive(preview, event));
    signal.addEventListener("abort", preview.abort, { once: true });
    preview.timer = detachDatabaseScope(() => setInterval(() => void this.#heartbeat(preview), 1000));

    try {
      worker.send({
        case: "agentPreview",
        value: {
          kind: {
            case: "start",
            value: {
              previewId: id,
              threadId: request.threadId,
              scope,
              deviceLeaseId: device?.leaseId ?? "",
              maxFps: request.maxFps || 12,
              followAgent: request.followAgent,
              agentToolDefaults: settings.agentToolDefaults,
            },
          },
        },
      });

      for (;;) {
        const event = await preview.mailbox.next();

        if (!event || preview.stopped) break;

        if (preview.tool === AgentTool.DEVICE && (event.state === "frame" || event.state === "ready"))
          await this.#authorize(preview);

        if (event.state === "frame") preview.delivered = event.frameId;
        yield event;

        if (event.state === "closed" || event.state === "error") break;

        if (event.state === "frame" && !preview.stopped && !preview.clientAck) {
          if (preview.tool === AgentTool.DEVICE) await this.#authorize(preview);
          preview.acknowledged = event.frameId;
          this.#ack(preview);
        }
      }
    } finally {
      this.#stop(preview);
    }
  }

  #receive(preview: Preview, event?: AgentPreviewEvent): void {
    if (
      !event ||
      !preview.worker.isOpen ||
      this.core.link.connections.get(preview.worker.workerId) !== preview.worker
    ) {
      this.#stop(preview, new ConnectError("The preview's computer disconnected", Code.Unavailable));

      return;
    }

    if (preview.stopped || preview.terminal) return;

    if (
      !validPreviewEvent(event, preview.tool) ||
      (event.state === "frame" &&
        (event.frameId <= preview.seen || (event.followingAgent || event.agentObservation) !== preview.followAgent))
    ) {
      this.#stop(preview, new ConnectError("Invalid preview frame or metadata", Code.DataLoss));

      return;
    }

    try {
      event = devicePreviewEvent(preview, event);
    } catch (cause) {
      this.#stop(preview, ConnectError.from(cause));

      return;
    }

    if (event.state === "frame") preview.seen = event.frameId;
    preview.terminal = event.state === "error" || event.state === "closed";
    const discarded = preview.mailbox.push(event);

    // Release the worker's slot for a superseded target without treating the frame as delivered to the client.
    if (discarded) this.#ack(preview, discarded);
  }

  async input(request: ui.SendAgentPreviewInputRequest): Promise<ui.WorkerOperationResponse> {
    if (!AGENT_WORKER_ID.test(request.previewId)) throw new ConnectError("Invalid preview id", Code.InvalidArgument);
    validatePreviewInputs(request.inputs);
    const preview = this.#sessions.get(request.previewId);

    if (!preview || preview.threadId !== request.threadId || preview.stopped || preview.terminal)
      throw new ConnectError("Preview unavailable; reopen it", Code.NotFound);
    await this.#authorize(preview);

    if (preview.stopped || preview.terminal || this.#sessions.get(preview.id) !== preview)
      throw new ConnectError("Preview unavailable; reopen it", Code.NotFound);

    if (preview.followAgent)
      throw new ConnectError("Open the window in interactive Preview to send input", Code.FailedPrecondition);
    const now = Date.now();
    preview.inputTokens = Math.min(256, preview.inputTokens + (now - preview.inputTime) * 0.256);
    preview.inputTime = now;

    if (request.inputs.length > preview.inputTokens)
      throw new ConnectError("Preview input is arriving too quickly", Code.ResourceExhausted);
    preview.inputTokens -= request.inputs.length;

    const inputs = request.inputs.some((input) => input.kind === "login")
      ? await resolvePreviewLogins(this.core, preview, request.inputs)
      : request.inputs;

    if (inputs !== request.inputs) await this.#authorize(preview);

    if (preview.stopped || preview.terminal || this.#sessions.get(preview.id) !== preview)
      throw new ConnectError("Preview unavailable; reopen it", Code.NotFound);
    preview.worker.send({
      case: "agentPreview",
      value: {
        kind: {
          case: "input",
          value: {
            previewId: preview.id,
            inputs,
          },
        },
      },
    });

    return create(ui.WorkerOperationResponseSchema);
  }

  async acknowledge(request: ui.AckAgentPreviewRequest): Promise<ui.WorkerOperationResponse> {
    if (!AGENT_WORKER_ID.test(request.previewId) || request.frameId <= 0n)
      throw new ConnectError("Invalid preview acknowledgement", Code.InvalidArgument);
    const preview = this.#sessions.get(request.previewId);

    if (!preview || preview.threadId !== request.threadId || preview.stopped || preview.terminal)
      throw new ConnectError("Preview unavailable; reopen it", Code.NotFound);
    await this.#authorize(preview);

    if (preview.stopped || preview.terminal || this.#sessions.get(preview.id) !== preview)
      throw new ConnectError("Preview unavailable; reopen it", Code.NotFound);

    if (!preview.clientAck)
      throw new ConnectError("This preview acknowledges frames through its stream", Code.FailedPrecondition);

    // Receiving worker data does not prove delivery: the mailbox may still hold or replace it.
    if (request.frameId !== preview.delivered && request.frameId !== preview.acknowledged)
      throw new ConnectError("Acknowledge a frame delivered by this preview", Code.InvalidArgument);
    preview.acknowledged = request.frameId;
    this.#ack(preview);

    return create(ui.WorkerOperationResponseSchema);
  }

  #ack(preview: Preview, frameId = preview.acknowledged): void {
    preview.worker.send({
      case: "agentPreview",
      value: {
        kind: {
          case: "ack",
          value: {
            previewId: preview.id,
            frameId,
          },
        },
      },
    });
  }

  async #heartbeat(preview: Preview): Promise<void> {
    if (preview.checking || preview.stopped) return;
    preview.checking = true;

    try {
      await this.#authorize(preview);

      if (!preview.stopped) this.#ack(preview);
    } catch (cause) {
      this.#stop(preview, ConnectError.from(cause));
    } finally {
      preview.checking = false;
    }
  }

  #stop(preview: Preview, cause?: Error): void {
    if (preview.stopped) return;
    preview.stopped = true;
    clearInterval(preview.timer);
    preview.signal.removeEventListener("abort", preview.abort);
    preview.worker.previewWatches.delete(preview.id);
    this.#sessions.delete(preview.id);
    preview.mailbox.close(cause);

    if (preview.worker.isOpen) {
      try {
        preview.worker.send({
          case: "agentPreview",
          value: { kind: { case: "stop", value: { previewId: preview.id } } },
        });
      } catch {
        /* The original link closed; previews are never resent to its replacement. */
      }
    }
  }
}
