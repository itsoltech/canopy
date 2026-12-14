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
  UserInputSchema,
  TurnOutcome,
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
  "Codex joins a running turn via Quicksilver v2 and leaves it running on hangup",
  async () => {
    const root = temp("canopy-codex-voice-");
    const home = join(root, "home");
    mkdirSync(home);

    const offers: string[] = [];
    const sides: string[] = [];
    const protocols: (string | null)[] = [];
    const answers: string[] = [];
    const transcripts: string[] = [];
    const contexts: string[] = [];
    const commands: string[] = [];
    let steered = false;
    const turnId = crypto.randomUUID();
    const working = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<TurnOutcome>();

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request, server) {
        const url = new URL(request.url);

        if (url.pathname === "/v1/responses" && request.method === "POST") {
          if ((await request.text()).includes("Change direction")) steered = true;
          working.resolve();
          await release.promise;

          const item = {
            type: "message",
            id: "answer",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: "Work complete", annotations: [] }],
          };

          const frames = [
            { type: "response.output_item.done", output_index: 0, item },
            {
              type: "response.completed",
              response: {
                id: "held",
                status: "completed",
                output: [item],
                usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
              },
            },
          ];

          return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""), {
            headers: { "content-type": "text/event-stream" },
          });
        }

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
          void call.appendContext("Thread follow-up");
          void call.question("test", "Which format?");
        },
        message(ws, frame) {
          const message = frame.toString();

          if (!message.includes("Thread follow-up") && !message.includes("Which format?")) return;
          contexts.push(message);

          if (contexts.length !== 2) return;
          ws.send(
            JSON.stringify({
              type: "delegation.created",
              offset_ms: 100,
              item: {
                id: "delegation_join",
                type: "delegation",
                target: "client",
                content: [{ type: "input_text", text: "Change direction" }],
              },
            }),
          );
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
        if (
          event.turnId === turnId &&
          event.body.case === "itemCompleted" &&
          event.body.value.item?.content.case === "userMessage"
        )
          commands.push(event.body.value.item.content.value.text);

        if (event.turnId === turnId && event.body.case === "turnFinished") finished.resolve(event.body.value.outcome);

        if (
          !event.turnId &&
          event.body.case === "itemCompleted" &&
          event.body.value.item?.content.case === "userMessage"
        ) {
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
          yield* threads.startTurn(spec, turnId, create(UserInputSchema, { text: "Keep working" }));
          yield* Effect.promise(() => working.promise);
          yield* threads.voice(spec, call);
          expect(threads.running(spec.threadId)).toBe(true);
          release.resolve();
          expect(yield* Effect.promise(() => finished.promise)).toBe(TurnOutcome.COMPLETED);
        }).pipe(Effect.provide(layer), Effect.timeout("15 seconds"), Effect.scoped),
      );
      expect(offers).toHaveLength(1);
      expect(offers[0]).toContain("v=local-offer");
      expect(offers[0]).not.toContain("unrelated history");
      expect(sides).toEqual(["/v1/live/rtc_fixture"]);
      expect(protocols).toEqual(["quicksilver=v2", "quicksilver=v2"]);
      expect(answers).toEqual(["v=local-answer\r\n"]);
      expect(transcripts).toEqual(["spoken"]);
      expect(steered).toBe(true);
      expect(commands).toEqual(["Keep working"]);
      expect(contexts).toHaveLength(2);
      expect(contexts.find((text) => text.includes("Which format?"))).toContain("speakable");
      expect(contexts.find((text) => text.includes("Thread follow-up"))).not.toContain("speakable");
    } finally {
      release.resolve();
      await server.stop(true);
    }
  },
  25000,
);
