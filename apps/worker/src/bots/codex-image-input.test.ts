import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { AgentToolResultSchema, Provider, RunBotTurnSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Schema } from "effect";
import sharp from "sharp";
import { attachmentPath } from "@canopy/domain";
import { AttachmentFiles } from "../attachments/files.ts";
import { silentWav } from "./fixtures/audio.ts";
import { botImages } from "./images.ts";
import { codexTextCatalog } from "../providers/generate-text.ts";
import { resolveProfiles } from "../providers/profiles.ts";
import { botConnectorMcp } from "./connector-mcp.ts";
import { runCodexBot } from "./codex.ts";
import { botSession } from "./session.ts";

const temp = tempDirs();
const TOOL_NAME = "slack_import_fixture";
const CALL_ID = "import-image";

const Request = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      tools: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
    }),
  ),
  input: Schema.Array(
    Schema.Struct({
      type: Schema.String,
      call_id: Schema.optionalKey(Schema.String),
      role: Schema.optionalKey(Schema.String),
      content: Schema.optionalKey(Schema.Json),
      output: Schema.optionalKey(Schema.Json),
    }),
  ),
});

const decodeRequest = Schema.decodeUnknownSync(Request);

function responseStream(item: Schema.Json, id: string) {
  const events = [
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: {
        id,
        status: "completed",
        output: [item],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    },
  ];

  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

function imageImportModel() {
  const requests: (typeof Request.Type)[] = [];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/responses")
        return new Response(null, { status: 404 });

      const body = decodeRequest(await request.json());

      requests.push(body);

      if (requests.length > 1)
        return responseStream(
          {
            type: "message",
            id: "answer",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: "Done", annotations: [] }],
          },
          "response-answer",
        );

      const namespace = body.tools.find((tool) => tool.tools?.some((member) => member.name === TOOL_NAME))?.name;

      if (!namespace) throw new Error("The first model request did not advertise the MCP import tool");

      return responseStream(
        {
          type: "function_call",
          id: "import",
          call_id: CALL_ID,
          namespace,
          name: TOOL_NAME,
          arguments: "{}",
        },
        "response-import",
      );
    },
  });

  return { server, requests };
}

test.skipIf(!Bun.which("codex"))(
  "official Codex passes bot images and audio from the user message and the connector result to the model",
  async () => {
    const dir = temp("canopy-codex-image-");

    const png = await sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 240, g: 32, b: 64, alpha: 0.5 } },
    })
      .png()
      .toBuffer();

    const files = new AttachmentFiles(dir);
    const botId = crypto.randomUUID();
    const wav = silentWav();

    const audio = {
      attachmentId: crypto.randomUUID(),
      name: "voice.wav",
      kind: "file",
      mimeType: "application/octet-stream",
      sha256: createHash("sha256").update(wav).digest("hex"),
      sizeBytes: BigInt(wav.length),
    };

    const audioInput = { type: "input_audio", audio_url: `data:audio/wav;base64,${wav.toString("base64")}` };

    const attachment = {
      attachmentId: crypto.randomUUID(),
      name: "fixture.png",
      kind: "image",
      mimeType: "image/png",
      sha256: createHash("sha256").update(png).digest("hex"),
      sizeBytes: BigInt(png.length),
    };

    const input = create(RunBotTurnSchema, {
      botId,
      attachments: [attachment, audio].map((file) => ({
        ...file,
        path: attachmentPath(files.root, process.platform, botId, file.attachmentId, file.name),
      })),
      turnId: crypto.randomUUID(),
      provider: Provider.CODEX,
      model: "fixture-with-audio",
      instructions: "Use the import tool to get the image.",
      input: "Import the image",
      historyJson: "[]",
      tools: [{ name: TOOL_NAME, description: "Import an image", inputSchemaJson: '{"type":"object"}' }],
    });

    const signal = AbortSignal.timeout(15_000);
    const blobReads: string[][] = [];

    const mcp = botConnectorMcp(
      {
        callTool: async (call) =>
          create(AgentToolResultSchema, {
            callId: call.callId,
            content: "Image imported",
            attachments: [attachment, audio],
          }),
        fetchBlob: async (botId, sha, turnId) => {
          if (!turnId) throw new Error("The connector download requires the bot turn ID");
          blobReads.push([botId, sha, turnId]);

          return sha === audio.sha256 ? wav : png;
        },
      },
      input,
      signal,
    );

    const { server, requests } = imageImportModel();

    try {
      const profile = resolveProfiles([
        { kind: "cliproxyapi", id: "fixture", baseUrl: server.url.href, apiKey: "fixture", providers: ["codex"] },
      ]).find((entry) => entry.config.id === "fixture")?.resolved;

      if (!profile) throw new Error("Could not resolve the loopback model profile");

      // Feed the official CLI a stable declaration independent of its bundled model names.
      const session = botSession(input, { dataDir: dir, sourceHome: dir, linkLogin: false });
      const catalog = codexTextCatalog(input.model, "low", true);
      catalog.models[0]!.input_modalities.push("audio");
      const file = join(session.home, "fixture.json");
      writeFileSync(file, JSON.stringify(catalog));
      writeFileSync(join(session.home, "config.toml"), `model_catalog_json=${JSON.stringify(file)}\n`);

      await runCodexBot({
        input,
        profile,
        executable: "codex",
        clientVersion: "test",
        signal,
        session,
        media: mcp.media,
        mcp: {
          url: mcp.server.url,
          headers: Object.fromEntries(mcp.server.headers.map((h) => [h.name, h.value])),
        },
        record: async () => {},
        noteHarness: async () => {},
        content: (resumed) =>
          botImages(input, resumed, files, async (sha) => (sha === audio.sha256 ? wav : png), mcp.media),
      });

      expect(blobReads).toEqual([
        [input.botId, attachment.sha256, input.turnId],
        [input.botId, audio.sha256, input.turnId],
      ]);
      expect(requests[0]?.input).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: "user",
            content: expect.arrayContaining([expect.objectContaining({ type: "input_image" }), audioInput]),
          }),
        ]),
      );

      const result = requests[1]?.input.find(
        (item) => item.type === "function_call_output" && item.call_id === CALL_ID,
      );

      expect(result?.output).toEqual(
        expect.arrayContaining([
          audioInput,
          expect.objectContaining({ type: "input_text", text: "Image imported" }),
          expect.objectContaining({
            type: "input_image",
            image_url: expect.stringMatching(/^data:image\/png;base64,iVBOR/),
          }),
        ]),
      );
    } finally {
      mcp.close();
      await server.stop(true);
    }
  },
  20_000,
);
