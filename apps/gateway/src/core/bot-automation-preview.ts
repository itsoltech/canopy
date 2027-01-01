import { setTimeout as delay } from "node:timers/promises";
import { create, equals } from "@bufbuild/protobuf";
import { AgentPreviewEventSchema, AgentTool, RunAgentToolSchema, ui, type AgentToolOutput } from "@canopy/contracts";
import { MAX_PREVIEW_FPS } from "@canopy/domain/agent-tool-settings";
import { Code, ConnectError } from "@connectrpc/connect";
import { readDirectPreview } from "../bots/direct-preview.ts";
import { isUuid } from "../store/uuid.ts";
import { validPreviewEvent } from "./agent-preview-validation.ts";
import { runBotAutomation } from "./bot-automation-transport.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

const previewTools = { "": AgentTool.DESKTOP, browser: AgentTool.BROWSER, device: AgentTool.DEVICE };

function frame(tool: AgentTool, previewId: string, frameId: bigint, { data, mimeType, truncated }: AgentToolOutput) {
  const png = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const invalid = () => new ConnectError("Canopy can’t show this image. Reopen the preview.", Code.DataLoss);

  if (
    truncated ||
    mimeType !== "image/png" ||
    png.byteLength < 45 ||
    png.getUint32(0) !== 0x89504e47 ||
    png.getUint32(4) !== 0x0d0a1a0a ||
    png.getUint32(8) !== 13 ||
    png.getUint32(12) !== 0x49484452 ||
    png.getUint32(png.byteLength - 8) !== 0x49454e44
  )
    throw invalid();

  const event = create(AgentPreviewEventSchema, {
    previewId,
    frameId,
    state: "frame",
    mode: "screenshots",
    mimeType,
    data,
    width: png.getUint32(16),
    height: png.getUint32(20),
  });

  if (!validPreviewEvent(event, tool)) throw invalid();

  return event;
}

/** Read-only screenshots. No thread session, input mailbox or frame acknowledgements. */
export class BotAutomationPreviews {
  readonly #viewers = new Map<string, string>();

  constructor(private readonly core: GatewayCore) {}

  async *watch(owner: string, request: ui.WatchAgentPreviewRequest, signal: AbortSignal) {
    const { botId, botTurnId, maxFps } = request;
    const schema = ui.WatchAgentPreviewRequestSchema;

    if (
      !isUuid(botId) ||
      !isUuid(botTurnId) ||
      maxFps > MAX_PREVIEW_FPS ||
      !equals(schema, request, create(schema, { botId, botTurnId, maxFps }))
    )
      throw new ConnectError("Canopy can’t open this preview. Reopen it from the bot chat.", Code.InvalidArgument);

    const read = () => this.core[coreState].actions.run(readDirectPreview(owner, botId, botTurnId));
    const target = await read();

    if (!target?.label)
      throw new ConnectError("Preview is unavailable. Check the bot’s current task.", Code.PermissionDenied);
    const { worker, kind, label, session, revision, platform, deviceId } = target;
    const tool = previewTools[kind];

    // A turn can have several approved sessions, even for devices with identical display names.
    const current = async () => {
      const live = await read();

      if (
        signal.aborted ||
        live?.worker !== worker ||
        live.kind !== kind ||
        // The bot may have switched away and back within one screenshot.
        live.previousScopeId !== target.previousScopeId ||
        live.session !== session ||
        live.revision !== revision ||
        live.platform !== platform ||
        live.deviceId !== deviceId ||
        live.label !== label
      )
        return;

      return live;
    };

    if (this.#viewers.size >= 64 || [...this.#viewers.values()].filter((id) => id === worker).length >= 4)
      throw new ConnectError("Too many previews are open. Close one and try again.", Code.ResourceExhausted);
    const previewId = crypto.randomUUID();
    this.#viewers.set(previewId, worker);

    try {
      let frameId = 0n;
      let windowId = target.windowId;

      while (!signal.aborted) {
        const operation = create(RunAgentToolSchema, {
          tool,
          operation: "screenshot",
          session,
          app: kind ? "" : label,
          windowId,
          platform,
          deviceId,
        });

        const output = await runBotAutomation(this.core, worker, operation, signal, revision);
        const live = await current();

        if (!live) return;

        if (live.windowId === windowId) yield frame(tool, previewId, ++frameId, output);
        await delay(1000, undefined, { signal });
        const next = await current();

        if (!next) return;
        windowId = next.windowId;
      }
    } catch (error) {
      // A revoked grant can end the stream while the worker is capturing a frame.
      if (
        signal.aborted ||
        (error instanceof ConnectError && (error.code === Code.PermissionDenied || error.code === Code.Aborted))
      )
        return;
      throw error;
    } finally {
      this.#viewers.delete(previewId);
    }
  }
}
