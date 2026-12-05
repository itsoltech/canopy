import { roomQuestionTimeout } from "./room-session.ts";
import { recordBotSession } from "./session-notice.ts";
import { AcpClient, AcpError, type SessionUpdate } from "@canopy/acp";
import type { JsonValue } from "@canopy/domain";
import { statSync } from "node:fs";
import { join } from "node:path";
import { grokLaunch } from "../providers/grok/launch.ts";
import { GrokSessionCost } from "../providers/grok/consumed-usage.ts";
import { GrokEventMapper } from "../providers/grok/mapping.ts";
import { grokStopReason, grokTranscriptPath } from "../providers/grok/transcript.ts";
import { BotHarnessFailure, type BotHarnessContext } from "./types.ts";
import { inlineImages } from "../images/previews.ts";
import { ItemStatus } from "@canopy/contracts";
import { isString } from "../providers/json.ts";

/** The CLI may echo MCP images in ACP tool updates. Leave their bytes out of Canopy's journal. */
function withoutToolImages(update: SessionUpdate): SessionUpdate {
  if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return update;
  const images = inlineImages(JSON.stringify(update), `:${update.toolCallId}`);

  if (!images.length) return update;

  const rawOutput = JSON.stringify(update.rawOutput, (_key, value: JsonValue) =>
    isString(value)
      ? images.reduce((text, image) => (image.base64 ? text.replaceAll(image.base64, "[image omitted]") : text), value)
      : value,
  );

  return {
    ...update,
    ...(update.content && {
      content: update.content.filter((block) => block.type !== "content" || block.content.type !== "image"),
    }),
    ...(rawOutput !== undefined && { rawOutput: JSON.parse(rawOutput) }),
  };
}

/** ACP owns inference; the only tools exposed by the curated agent are Canopy MCP. */
export async function runGrokBot(ctx: BotHarnessContext): Promise<void> {
  const { input, session, signal } = ctx;
  signal.throwIfAborted();

  if (input.serviceTier && input.serviceTier !== "default") throw new BotHarnessFailure("SPEED_UNAVAILABLE");

  const launch = grokLaunch({
    dataDir: session.home,
    executable: ctx.executable,
    profile: ctx.profile,
    model: input.model,
    effort: input.effort,
    readOnly: true,
    linkDeviceLogin: session.linkLogin,
    bot: {
      cwd: session.cwd,
      instructions: input.instructions,
      sourceHome: session.sourceHome,
      webAccess: input.webAccess,
    },
  });

  const questionWait = roomQuestionTimeout(input);

  const client = new AcpClient({
    ...launch.options,
    ...(questionWait && { promptTimeoutMs: questionWait }),
    // Every CLI permission is denied. Canopy MCP approvals are enforced independently in the gateway.
    callbacks: { requestPermission: async () => ({ outcome: { outcome: "cancelled" } }) },
  });

  let id = "";

  const cancel = () => {
    if (id) void client.cancel(id).catch(() => undefined);
    // ACP cancellation is a notification: a wedged provider may never finish its prompt stream.
    void client.dispose();
  };

  signal.addEventListener("abort", cancel, { once: true });

  try {
    signal.throwIfAborted();
    const info = await client.initialize();
    const hasImages = input.attachments.some((a) => a.kind === "image");

    if (hasImages && !info.agentCapabilities?.promptCapabilities?.image)
      throw new BotHarnessFailure("IMAGE_UNAVAILABLE", "Update the Grok CLI to receive images.");

    if (input.tools.length && !info.agentCapabilities?.mcpCapabilities?.http)
      throw new BotHarnessFailure("MCP_UNAVAILABLE");

    const servers = input.tools.length
      ? [
          {
            type: "http" as const,
            name: "canopy",
            url: ctx.mcp.url,
            headers: Object.entries(ctx.mcp.headers).map(([name, value]) => ({ name, value })),
          },
        ]
      : [];

    const root = join(session.home, "grok", ctx.profile.id, "sessions");

    const resumed =
      session.id && client.canRestore
        ? await client.restoreSession(session.id, session.cwd, servers).catch((error) => {
            if (!(error instanceof AcpError)) throw error;

            if (/^(?:session (?:missing|not found)|no such session)\b/i.test(error.message)) return undefined;

            // Grok 1.0 also uses a generic path error. Check for the CLI's actual model history
            // before treating that response as a missing session.
            if (
              error.code === -32603 &&
              error.message === "Path not found." &&
              !grokTranscriptPath(root, session.id, "chat_history.jsonl")
            )
              return undefined;
            throw error;
          })
        : undefined;

    const opened = resumed ?? (await client.newSession(session.cwd, servers));
    id = opened.sessionId;
    session.save(id, Boolean(resumed));
    await recordBotSession(
      ctx,
      "grok",
      Boolean(resumed),
      client.canRestore ? "transcript_missing" : "resume_unsupported",
    );

    const transcript = grokTranscriptPath(root, id);

    await ctx.noteHarness({
      harness: "grok",
      transcript: root,
      sessionId: id,
      offset: transcript ? statSync(transcript).size : 0,
      providerTurn: "",
    });

    if (opened.models && opened.models.currentModelId !== input.model) await client.setModel(id, input.model);
    signal.throwIfAborted();

    const mapper = new GrokEventMapper(
      input.turnId,
      session.cwd,
      new GrokSessionCost(Boolean(resumed)),
      ctx.xaiPricing,
    );

    let complete = false;

    const content = await ctx.content(Boolean(resumed));

    for await (const event of client.prompt(id, [
      { type: "text", text: `${input.instructions}\n\n${content.text}` },
      ...content.images.map((image) => ({
        type: "image" as const,
        data: Buffer.from(image.data).toString("base64"),
        mimeType: image.mimeType,
      })),
    ])) {
      if (event.type === "update") {
        signal.throwIfAborted();

        for (const init of mapper.update(withoutToolImages(event.update))) await ctx.record(init);
      } else {
        for (const init of await mapper.complete(event)) await ctx.record(init);
        signal.throwIfAborted();

        if (event.stopReason !== "end_turn") throw new BotHarnessFailure(grokStopReason(event.stopReason));
        complete = true;
      }
    }

    for (const init of mapper.finish(ItemStatus.COMPLETED, complete)) await ctx.record(init);

    if (!complete) throw new BotHarnessFailure("process_exit");
  } finally {
    signal.removeEventListener("abort", cancel);
    await client.dispose();
    launch.cleanup();
  }
}
