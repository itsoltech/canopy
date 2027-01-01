import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  GoalDirective,
  InteractionResponseSchema,
  ForkSpecSchema,
  ThreadSpecSchema,
  UserInputSchema,
  type ThreadEvent,
  TurnOrigin,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { Journal } from "../../journal/index.ts";
import { resolveProfiles } from "../profiles.ts";
import { CodexThreads } from "./threads.ts";

const temporary = tempDirs();

const records = (path: string) =>
  readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => Schema.decodeUnknownSync(Schema.JsonObject)(JSON.parse(line)));

for (const disabled of [false, true])
  test(`Codex forwards account tiers and resets every native lifecycle request; disabled=${disabled}`, async () => {
    const root = temporary("canopy-codex-tiers-");
    const trace = join(root, "trace.jsonl");
    const events: ThreadEvent[] = [];
    const profile = resolveProfiles([{ id: "native", kind: "native", providers: ["codex"] }])[0]!.resolved!;

    const runtime = ManagedRuntime.make(
      CodexThreads.layer({
        launch: {
          command: [process.execPath, join(import.meta.dir, "../fixtures/service-tiers.ts"), "--codex"],
          env: { PATH: process.env["PATH"], TIER_TRACE: trace, ...(disabled && { TIER_DISABLED: "1" }) },
        },
        clientVersion: "test",
        profile: () => profile,
        publish: (event) => events.push(event),
        interact: async () => create(InteractionResponseSchema),
        callTool: async () => create(AgentToolResultSchema),
      }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db")))),
    );

    try {
      const threads = await runtime.runPromise(CodexThreads);
      const catalog = await runtime.runPromise(threads.listModels("native"));
      expect(catalog.models[0]?.serviceTiers?.map((tier) => tier.id)).toEqual(
        disabled ? undefined : ["fast", "ultrafast"],
      );

      const spec = create(ThreadSpecSchema, {
        threadId: crypto.randomUUID(),
        cwd: root,
        model: "fixture",
        serviceTier: disabled ? "" : "fast",
      });

      await runtime.runPromise(threads.create(spec));
      const turnId = crypto.randomUUID();
      await runtime.runPromise(
        threads.startTurn(spec, turnId, create(UserInputSchema, { text: "First" }), {
          model: "",
          effort: "",
          serviceTier: disabled ? "default" : "ultrafast",
        }),
      );

      if (!disabled) {
        const rejected = await runtime.runPromise(
          threads
            .steer(spec.threadId, turnId, crypto.randomUUID(), create(UserInputSchema, { text: "Different speed" }), {
              serviceTier: "default",
            })
            .pipe(Effect.flip),
        );

        expect(rejected.code).toBe("STEER_REJECTED");
        await runtime.runPromise(
          threads.steer(spec.threadId, turnId, crypto.randomUUID(), create(UserInputSchema, { text: "Keep speed" })),
        );
      }

      await runtime.runPromise(
        threads.startTurn(spec, crypto.randomUUID(), create(UserInputSchema, { text: "Reset override" }), {
          model: "",
          effort: "",
          serviceTier: "default",
        }),
      );
      await runtime.runPromise(
        threads.startTurn(spec, crypto.randomUUID(), create(UserInputSchema, { text: "Inherit thread" }), {
          model: "",
          effort: "",
          serviceTier: "",
        }),
      );

      const reset = create(ThreadSpecSchema, {
        threadId: crypto.randomUUID(),
        providerThreadId: "saved-session",
        cwd: root,
        model: "fixture",
      });

      await runtime.runPromise(
        threads.startTurn(reset, crypto.randomUUID(), create(UserInputSchema, { text: "Resume standard" })),
      );
      await runtime.runPromise(
        threads.startTurn(reset, crypto.randomUUID(), create(UserInputSchema, { text: "Explicit standard" }), {
          model: "",
          effort: "",
          serviceTier: "default",
        }),
      );
      await runtime.runPromise(
        threads.create(
          create(ThreadSpecSchema, { ...reset, threadId: crypto.randomUUID() }),
          create(ForkSpecSchema, {
            sourceThreadId: spec.threadId,
            sourceProviderThreadId: "source",
            afterTurnId: "",
            afterProviderTurnRef: "",
          }),
        ),
      );
      const wire = records(trace);

      const usage = () =>
        events.flatMap((event) =>
          event.body.case === "usageUpdated" && event.body.value.usage?.scope ? [event.body.value.usage] : [],
        );

      await runtime.runPromise(
        Effect.gen(function* () {
          while (usage().length < 5) yield* Effect.sleep("5 millis");
        }).pipe(Effect.timeout("5 seconds")),
      );
      expect(usage().map((snapshot) => snapshot.requestedServiceTier)).toEqual([
        disabled ? "default" : "ultrafast",
        "default",
        disabled ? "default" : "fast",
        "default",
        "default",
      ]);
      expect(usage().map((snapshot) => snapshot.reportedCostUsd)).toEqual([42, 42, 42, 42, 42]);

      const native = wire.filter((row) =>
        ["thread/start", "thread/resume", "thread/fork", "turn/start"].includes(String(row["method"])),
      );

      expect(native.map((row) => row["params"])).toMatchObject([
        { serviceTier: disabled ? "default" : "fast" },
        { serviceTier: disabled ? "default" : "ultrafast" },
        { serviceTier: "default" },
        { serviceTier: disabled ? "default" : "fast" },
        { serviceTier: "default" },
        { serviceTier: "default" },
        { serviceTier: "default" },
        { serviceTier: "default" },
      ]);

      const unavailable = await runtime.runPromise(
        threads
          .startTurn(reset, crypto.randomUUID(), create(UserInputSchema, { text: "Unavailable" }), {
            model: "",
            effort: "",
            serviceTier: disabled ? "fast" : "invented",
          })
          .pipe(Effect.flip),
      );

      expect(unavailable.message).toContain("unavailable");
      expect(wire.filter((row) => row["method"] === "turn/steer")).toHaveLength(disabled ? 0 : 1);

      const resumed = create(ThreadSpecSchema, {
        ...reset,
        threadId: crypto.randomUUID(),
        providerThreadId: "saved-goal",
        serviceTier: disabled ? "" : "fast",
      });

      await runtime.runPromise(threads.setGoal(resumed, GoalDirective.RUN, "Continue this goal", 0n));

      const started = await runtime.runPromise(
        Effect.gen(function* () {
          while (true) {
            const event = events.find(
              (event) => event.threadId === resumed.threadId && event.body.case === "turnStarted",
            );

            if (event?.body.case === "turnStarted") return { turnId: event.turnId, ...event.body.value };
            yield* Effect.sleep("5 millis");
          }
        }).pipe(Effect.timeout("5 seconds")),
      );

      expect(started.origin).toBe(TurnOrigin.PROVIDER);
      const steerId = crypto.randomUUID();
      await runtime.runPromise(
        threads.steer(resumed.threadId, started.turnId, steerId, create(UserInputSchema, { text: "Follow-up" }), {
          serviceTier: disabled ? "default" : "fast",
        }),
      );
      expect(records(trace).findLast((row) => row["method"] === "turn/steer")?.["params"]).toMatchObject({
        expectedTurnId: started.providerTurnRef,
        clientUserMessageId: steerId,
      });
    } finally {
      await runtime.dispose();
    }
  }, 15_000);

test("Codex uses proxy-only reasoning levels and restores the advertised default after an override", async () => {
  const root = temporary("canopy-codex-efforts-");
  const trace = join(root, "trace.jsonl");
  const model = "gpt-6.3-astra";
  let available = true;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);

      if (url.pathname !== "/v1/models") return new Response(null, { status: 404 });

      if (!url.search) return Response.json({ data: [{ id: model, owned_by: "openai" }] });

      if (!available || url.searchParams.get("client_version") !== "0.177.3")
        return new Response(null, { status: 404 });

      const metadata = {
        supported_reasoning_levels: [{ effort: "medium" }, { effort: "ultra" }, { effort: "persistent" }],
        default_reasoning_level: "medium",
      };

      return Response.json({
        models: [
          { slug: model, ...metadata },
          { slug: "gpt-unserved", ...metadata },
        ],
      });
    },
  });

  const profile = resolveProfiles([
    { id: "proxy", kind: "cliproxyapi", baseUrl: server.url.href, apiKey: "fixture", providers: ["codex"] },
  ]).find((p) => p.config.id === "proxy")!.resolved!;

  const runtime = ManagedRuntime.make(
    CodexThreads.layer({
      launch: {
        command: [process.execPath, join(import.meta.dir, "../fixtures/service-tiers.ts"), "--codex"],
        env: { PATH: process.env["PATH"], TIER_TRACE: trace },
      },
      clientVersion: "test",
      profile: () => profile,
      publish: () => {},
      interact: async () => create(InteractionResponseSchema),
      callTool: async () => create(AgentToolResultSchema),
    }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db")))),
  );

  try {
    const threads = await runtime.runPromise(CodexThreads);
    const catalog = await runtime.runPromise(threads.listModels("proxy"));
    expect(catalog.models).toMatchObject([
      { id: model, efforts: ["medium", "ultra", "persistent"], defaultEffort: "medium" },
    ]);

    const spec = create(ThreadSpecSchema, {
      threadId: crypto.randomUUID(),
      cwd: root,
      model,
      providerProfileId: "proxy",
    });

    await runtime.runPromise(threads.create(spec));

    for (const effort of ["persistent", ""]) {
      await runtime.runPromise(
        threads.startTurn(spec, crypto.randomUUID(), create(UserInputSchema, { text: "Next" }), {
          model,
          effort,
          serviceTier: "",
        }),
      );
    }

    expect(
      records(trace)
        .filter((row) => row["method"] === "turn/start")
        .map((row) => row["params"]),
    ).toMatchObject([
      { model, effort: "persistent" },
      { model, effort: "medium" },
    ]);
    available = false;
    expect((await runtime.runPromise(threads.listModels("proxy", true))).models).toMatchObject([
      { id: model, efforts: [] },
    ]);
  } finally {
    await runtime.dispose();
    await server.stop(true);
  }
});
