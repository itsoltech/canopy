import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  MentionKind,
  ThreadSpecSchema,
  UserInputSchema,
  type ThreadEvent,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer } from "effect";
import { readMedia } from "../../media/index.ts";
import { Journal } from "../../journal/index.ts";
import { resolveProfiles } from "../profiles.ts";
import { CodexThreads } from "./threads.ts";

const temp = tempDirs();

test("Codex uses the selected model's media capabilities for resume, steering and tool output", async () => {
  const root = temp("canopy-codex-media-");
  const events: ThreadEvent[] = [];
  const calls: boolean[] = [];
  const profile = resolveProfiles([{ id: "native", kind: "native", providers: ["codex"] }])[0]!.resolved!;

  const cache = {
    fetched_at: new Date().toISOString(),
    client_version: "test",
    identity: "fixture",
    models: [{ slug: "sound", supports_image_detail_original: true }],
  };

  writeFileSync(join(root, "models_cache.json"), JSON.stringify(cache, null, 2));

  const layer = CodexThreads.layer({
    launch: {
      command: [process.execPath, join(import.meta.dir, "fixtures/media-input.ts")],
      env: { PATH: process.env["PATH"], CODEX_HOME: root },
    },
    clientVersion: "test",
    profile: () => profile,
    publish: (event) => events.push(event),
    interact: async () => create(InteractionResponseSchema),
    callTool: async () => create(AgentToolResultSchema, { isError: true }),
    readMedia: async (_id, name, args, audio) => {
      calls.push(audio);

      if (!audio) return readMedia(name, args, { cwd: root, roots: [root] }, audio);

      return [{ type: "audio", mimeType: "audio/wav", base64: "AAAA" }];
    },
  }).pipe(Layer.provide(Journal.layer(join(root, "journal.db"))));

  const spec = create(ThreadSpecSchema, { threadId: crypto.randomUUID(), cwd: root });
  const file = { kind: "file", mimeType: "application/octet-stream", sizeBytes: 12n };

  const input = create(UserInputSchema, {
    text: "▶[a] / [b]!",
    attachments: [
      { ...file, attachmentId: "extra", name: "extra.mp3", path: "extra.mp3" },
      { ...file, attachmentId: "large", name: "long.wav", path: "long.wav", sizeBytes: 2_097_153n },
      { ...file, attachmentId: "a", name: "sound.wav", path: "sound.wav" },
      { attachmentId: "b", kind: "image", mimeType: "image/png", path: "still.png" },
    ],
    mentions: [
      { kind: MentionKind.ATTACHMENT, start: 1, end: 4, name: "a" },
      { kind: MentionKind.ATTACHMENT, start: 7, end: 10, name: "b" },
    ],
  });

  const responses: string[] = [];

  await Effect.runPromise(
    Effect.gen(function* () {
      const threads = yield* CodexThreads;

      spec.providerThreadId = yield* threads.create(spec);
      yield* threads.unload(spec.threadId);

      for (const model of ["sound", ""]) {
        const turnId = crypto.randomUUID();
        const nativeId = yield* threads.startTurn(spec, turnId, input, { model, effort: "" });
        responses.push(join(root, `${nativeId}.json`));
        yield* threads.steer(spec.threadId, turnId, crypto.randomUUID(), input);

        while (!events.some((event) => event.turnId === turnId && event.body.case === "turnFinished"))
          yield* Effect.sleep("5 millis");
      }
    }).pipe(Effect.provide(layer), Effect.scoped, Effect.timeout("4 seconds")),
  );

  expect(JSON.parse(readFileSync(join(root, "tools.json"), "utf8"))).toEqual(
    expect.arrayContaining(["media_info", "listen_audio", "view_video"]),
  );
  expect(JSON.parse(readFileSync(responses[0]!, "utf8"))).toMatchObject({
    result: { isError: false, content: [{ type: "audio", mimeType: "audio/wav", data: "AAAA" }] },
  });
  expect(JSON.parse(readFileSync(responses[1]!, "utf8"))).toMatchObject({
    result: { isError: true, content: [{ type: "text", text: "The current model does not accept audio." }] },
  });

  const echoes = events.filter((event) => event.body.case === "itemCompleted" && event.rawJson);
  expect(calls).toEqual([true, true, false, false]);
  expect(echoes).toHaveLength(6);

  for (const event of [echoes[0]!, echoes[1]!, echoes[3]!, echoes[4]!]) {
    expect(event.body.value).toMatchObject({
      item: { content: { case: "userMessage", value: { text: input.text, mentions: input.mentions } } },
    });
  }

  const withAudio = [
    { type: "text", text: "▶[a]", text_elements: [{ byteRange: { start: 3, end: 6 } }] },
    { type: "localAudio", path: "sound.wav" },
    { type: "text", text: " / [b]" },
    { type: "localImage", path: "still.png", detail: "original" },
    { type: "text", text: "!" },
    { type: "localAudio", path: "extra.mp3" },
  ];

  for (const event of echoes.slice(0, 2)) {
    expect(JSON.parse(event.rawJson)).toMatchObject({ params: { item: { content: withAudio } } });
    expect(event.rawJson).not.toContain("long.wav");
  }

  expect(JSON.parse(echoes[2]!.rawJson)).toMatchObject({
    params: { item: { success: true, contentItems: [{ type: "inputAudio", audioUrl: "data:audio/wav;base64,AAAA" }] } },
  });

  for (const event of echoes.slice(3, 5)) {
    expect(event.rawJson).not.toContain("localAudio");
    expect(event.rawJson).not.toContain('"detail"');
    expect(event.rawJson).toContain("localImage");
  }
});
