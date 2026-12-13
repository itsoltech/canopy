import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadSpecSchema,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer } from "effect";
import { Journal } from "../../journal/index.ts";
import { VoiceCall } from "../../runtime/voice-call.ts";
import { resolveProfiles } from "../profiles.ts";
import { codexAppServerLaunch } from "./launch.ts";
import { CodexThreads } from "./threads.ts";

const temp = tempDirs();
const codex = Bun.which("codex");

// Exercise both independent realtime routes with a real app-server and only local fake services.
test.skipIf(!codex)(
  "Codex uses Quicksilver v2 for both proxy routes and omits machine context",
  async () => {
    const root = temp("canopy-codex-voice-");
    const home = join(root, "home");
    mkdirSync(home);

    const offers: string[] = [];
    const sides: string[] = [];
    const protocols: (string | null)[] = [];
    const answers: string[] = [];
    const transcripts: string[] = [];

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request, server) {
        const url = new URL(request.url);

        if (server.upgrade(request)) {
          sides.push(url.pathname);
          protocols.push(request.headers.get("openai-alpha"));

          return;
        }

        if (request.method === "POST" && url.pathname === "/v1/live") {
          protocols.push(request.headers.get("openai-alpha"));
          offers.push(await request.text());

          return new Response("v=local-answer\r\n", { headers: { Location: "/v1/live/rtc_fixture" } });
        }

        return Response.json({ data: [] });
      },
      websocket: {
        open(ws) {
          ws.send(JSON.stringify({ type: "session.started", session: { id: "local" } }));
          ws.send(
            JSON.stringify({
              type: "turn.done",
              turn: { id: "test", role: "user", transcript: "spoken" },
            }),
          );
        },
      },
    });

    const fallback = new URL("unselected/v1", server.url).href;
    writeFileSync(
      join(home, "config.toml"),
      [
        'experimental_realtime_ws_startup_context = "unrelated history"',
        `openai_base_url = "${fallback}"`,
        `experimental_realtime_ws_base_url = "${fallback}"`,
        `experimental_realtime_webrtc_call_base_url = "${fallback}"`,
      ].join("\n"),
    );

    const profile = resolveProfiles([
      { id: "proxy", kind: "cliproxyapi", baseUrl: server.url.href, apiKey: "fixture", providers: ["codex"] },
    ]).find((entry) => entry.config.id === "proxy")!.resolved!;

    const call = new VoiceCall(
      crypto.randomUUID(),
      "v=local-offer\r\n",
      (state, sdp) => {
        if (state === "answer" && sdp) answers.push(sdp);
      },
      () => {},
    );

    const layer = CodexThreads.layer({
      launch: codexAppServerLaunch([profile], { PATH: process.env["PATH"], HOME: root }, codex!, undefined, home),
      clientVersion: "test",
      profile: () => profile,
      publish(event) {
        if (event.body.case === "itemCompleted" && event.body.value.item?.content.case === "userMessage") {
          transcripts.push(event.body.value.item.content.value.text);
          call.close();
        }
      },
      interact: async () => create(InteractionResponseSchema, { allow: false }),
      callTool: async () => create(AgentToolResultSchema, { isError: true }),
    }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db"))));

    const spec = create(ThreadSpecSchema, {
      threadId: crypto.randomUUID(),
      provider: Provider.CODEX,
      providerProfileId: profile.id,
      cwd: root,
      model: "gpt-5.4",
      permissionMode: PermissionMode.READ_ONLY,
    });

    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const threads = yield* CodexThreads;
          spec.providerThreadId = yield* threads.create(spec);
          yield* threads.voice(spec, call);
        }).pipe(Effect.provide(layer), Effect.timeout("15 seconds"), Effect.scoped),
      );
      expect(offers).toHaveLength(1);
      expect(offers[0]).toContain("v=local-offer");
      expect(offers[0]).not.toContain("unrelated history");
      expect(sides).toEqual(["/v1/live/rtc_fixture"]);
      expect(protocols).toEqual(["quicksilver=v2", "quicksilver=v2"]);
      expect(answers).toEqual(["v=local-answer\r\n"]);
      expect(transcripts).toEqual(["spoken"]);
    } finally {
      await server.stop(true);
    }
  },
  25000,
);
