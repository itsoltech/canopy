import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { InputAttachmentSchema, Provider, RunBotTurnSchema } from "@canopy/contracts";
import { attachmentPath, BOT_READ_ATTACHMENT_TOOL } from "@canopy/domain";
import { tempDirs } from "@canopy/testing";
import { AttachmentFiles } from "../attachments/files.ts";
import { botConnectorMcp } from "./connector-mcp.ts";
import { silentWav } from "./fixtures/audio.ts";
import { botImages } from "./images.ts";

const temp = tempDirs();

test("an older gateway's historical files are neither fetched nor added to a bot input", async () => {
  const files = new AttachmentFiles(temp("canopy-bot-current-files-"));
  const botId = crypto.randomUUID();
  const data = new TextEncoder().encode("CURRENT_FILE_CONTENT");

  const attachment = (name: string, bytes: Uint8Array) => {
    const attachmentId = crypto.randomUUID();

    return create(InputAttachmentSchema, {
      attachmentId,
      name,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sizeBytes: BigInt(bytes.length),
      kind: "file",
      mimeType: "text/plain",
      path: attachmentPath(files.root, process.platform, botId, attachmentId, name),
    });
  };

  const current = attachment("current.txt", data);
  const earlier = attachment("earlier.txt", new TextEncoder().encode("EARLIER_FILE_CONTENT"));

  const input = create(RunBotTurnSchema, {
    botId,
    turnId: crypto.randomUUID(),
    input: "Read my current file",
    historyJson: "[]",
    attachments: [current],
    historyAttachments: [earlier],
  });

  const fetch = async (sha: string) => {
    if (sha !== current.sha256) throw new Error("Historical content must not be fetched");

    return data;
  };

  for (const resumed of [false, true]) {
    const content = await botImages(input, resumed, files, fetch);
    expect(content.text).toContain("CURRENT_FILE_CONTENT");
    expect(content.text).not.toContain("EARLIER_FILE_CONTENT");
    expect(content.text).not.toContain(earlier.attachmentId);
    expect(content.images).toEqual([]);
    expect(content.documents).toEqual([]);
    expect(existsSync(earlier.path)).toBe(false);
  }
});

test("bot MCP accepts only the current verified attachment ID for a recording", async () => {
  const files = new AttachmentFiles(temp("canopy-bot-media-"));
  const botId = crypto.randomUUID();
  const data = silentWav();

  function recording() {
    const attachmentId = crypto.randomUUID();

    return create(InputAttachmentSchema, {
      attachmentId,
      name: "voice.wav",
      sha256: createHash("sha256").update(data).digest("hex"),
      sizeBytes: BigInt(data.length),
      kind: "file",
      mimeType: "audio/wav",
      path: attachmentPath(files.root, process.platform, botId, attachmentId, "voice.wav"),
    });
  }

  const current = recording();
  const historical = recording();

  const input = create(RunBotTurnSchema, {
    botId,
    provider: Provider.CODEX,
    turnId: crypto.randomUUID(),
    files: true,
    attachments: [current],
    historyAttachments: [historical],
    tools: [{ name: BOT_READ_ATTACHMENT_TOOL, inputSchemaJson: '{"type":"object"}' }],
  });

  const denied = async () => {
    throw new Error("Unexpected gateway call");
  };

  const bus = botConnectorMcp({ callTool: denied, fetchBlob: denied }, input, new AbortController().signal);
  const { url, headers } = bus.server;

  const listen = async (path: string) => {
    const response = await fetch(url, {
      method: "POST",
      headers: Object.fromEntries(headers.map((h) => [h.name, h.value])),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "listen_audio", arguments: { path } },
      }),
    });

    return response.json();
  };

  try {
    bus.media.configure(["text", "image"]);
    const load = () => botImages(input, true, files, async () => data, bus.media);
    expect((await load()).audio).toEqual([]);
    expect(await listen(current.attachmentId)).toMatchObject({ error: { code: -32601 } });

    bus.media.configure(["text", "image", "audio"]);
    const rejected = { result: { isError: true, content: [{ text: expect.stringContaining("current message") }] } };
    expect(await listen(current.attachmentId)).toMatchObject(rejected);
    await load();
    expect(await listen(current.path)).toMatchObject(rejected);
    expect(await listen(historical.attachmentId)).toMatchObject(rejected);

    if (Bun.which("ffmpeg") && Bun.which("ffprobe"))
      expect(await listen(current.attachmentId)).toMatchObject({
        result: {
          isError: false,
          content: expect.arrayContaining([expect.objectContaining({ type: "audio", mimeType: "audio/wav" })]),
        },
      });
    const changed = Buffer.from(data);
    changed[44] = 1;
    writeFileSync(current.path, changed);
    expect(await listen(current.attachmentId)).toMatchObject({
      result: { isError: true, content: [{ text: expect.stringContaining("no longer matches the original upload") }] },
    });
  } finally {
    bus.close();
  }
});
