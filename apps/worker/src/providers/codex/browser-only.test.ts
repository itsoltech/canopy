import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  AgentTool,
  AgentToolResultSchema,
  CommandSchema,
  WorkerConfigSchema,
  PermissionMode,
  Provider,
  ThreadSpecSchema,
  type ThreadSpec,
  UserInputSchema,
  TurnOutcome,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer, Schema, ManagedRuntime } from "effect";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { WorkerHost } from "../../runtime/host.ts";
import type { LocalAgentToolMcpServer } from "../../agent-tools/index.ts";
import { Journal } from "../../journal/index.ts";
import { resolveProfiles } from "../profiles.ts";
import { browserCodexLaunch } from "./browser-only.ts";
import { CodexThreads } from "./threads.ts";
import { codexToolModel } from "../../bots/fixtures/codex-model.ts";

const temp = tempDirs();

const Inference = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      tools: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
    }),
  ),
});

const codex = process.env["CANOPY_LIVE_CODEX_BIN"] ?? Bun.which("codex");

function localMcpServers(root: string, spec: ThreadSpec): LocalAgentToolMcpServer[] {
  return [
    {
      name: "agent_browser",
      command: process.execPath,
      args: [join(import.meta.dir, "../../agent-tools-mcp/fixtures/server.ts"), join(root, "events")],
      scope: { tool: AgentTool.BROWSER, session: spec.threadId },
      managed: {
        tools: ["agent_browser_snapshot", "agent_browser_open", "agent_browser_eval", "agent_browser_fill_login"].map(
          (name) => ({ name, inputSchema: { type: "object" } }),
        ),
        call: async () => ({ content: [{ type: "text", text: "Synthetic browser snapshot" }] }),
      },
    },
  ];
}

test("an unknown CLI must demonstrate isolation before login, creation, and cold resume", async () => {
  const root = temp("canopy-browser-version-");
  const profile = resolveProfiles([], ["codex"]).find((p) => p.config.id === "native")?.resolved;

  if (!profile) throw new Error("Missing native fixture profile");

  const spec = create(ThreadSpecSchema, {
    threadId: Bun.randomUUIDv7(),
    provider: Provider.CODEX,
    model: "gpt-6.3-astra",
    cwd: root,
    localMcpTools: [AgentTool.BROWSER],
    browserOnly: true,
    hasDelegatingBot: true,
  });

  let logins = 0;

  const session = await browserCodexLaunch(
    root,
    { threadId: spec.threadId, model: spec.model, profileId: profile.id },
    profile,
    process.execPath,
    new AbortController().signal,
    async () => {
      logins++;

      return { type: "apiKey", apiKey: "fixture" };
    },
  );

  const scenario = (name: string) => writeFileSync(join(root, "scenario"), name);
  const trace = () => readFileSync(join(root, "trace"), "utf8");

  const layer = CodexThreads.layer({
    browser: session.browser,
    launch: {
      command: [
        process.execPath,
        join(import.meta.dir, "fixtures/browser-only.ts"),
        ...session.launch.command.slice(2),
      ],
      env: { ...session.launch.env, FIXTURE_ROOT: root },
    },
    localMcpServers: () => localMcpServers(root, spec),
    clientVersion: "test",
    profile: () => profile,
    publish: () => {},
    interact: async () => {
      throw new Error("Unexpected native interaction");
    },
    callTool: async () => create(AgentToolResultSchema, { isError: true }),
  }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db"))));

  const run = (resume: boolean) =>
    Effect.runPromise(
      CodexThreads.use((threads) =>
        Effect.gen(function* () {
          const input = create(UserInputSchema, { text: "Private task" });
          const turn = () => threads.startTurn(spec, Bun.randomUUIDv7(), input);
          const open = () => (resume ? turn() : threads.create(spec));
          scenario("wrong-model");
          const mismatch = yield* Effect.flip(open());
          expect(mismatch.message).toContain("configuration and model catalog");

          scenario("extra-native");
          const error = yield* Effect.flip(open());
          expect(error.message).toContain("browser-only tool catalog");
          expect(logins).toBe(resume ? 1 : 0);
          expect(trace().match(/^probe turn\/start$/gmu)).toHaveLength(resume ? 3 : 1);

          scenario("ok");

          if (!resume) spec.providerThreadId = yield* threads.create(spec);
          expect(yield* turn()).toBeTruthy();
          expect(logins).toBe(resume ? 2 : 1);

          scenario("extra-mcp");
          const denied = yield* Effect.flip(turn());
          expect(denied.message).toContain("restricted Browser catalog");

          writeFileSync(session.browser.catalog, "{}");
          const invalid = yield* Effect.flip(turn());
          expect(invalid.message).toContain("configuration and model catalog");
        }),
      ).pipe(Effect.provide(layer)),
    );

  const original = readFileSync(session.browser.catalog);
  await run(false);
  writeFileSync(session.browser.catalog, original);
  await run(true);
  expect(trace().match(/^thread\/start$/gmu)).toHaveLength(1);
  expect(trace().match(/^thread\/resume$/gmu)).toHaveLength(1);
  expect(trace().match(/^turn\/start$/gmu)).toHaveLength(2);
});

test.skipIf(!codex).each(["cliproxyapi", "native"] as const)(
  "official Codex keeps browser delegation isolated across a cold %s resume",
  async (kind) => {
    const native = kind === "native";
    const root = temp("canopy-browser-only-");

    const spec = create(ThreadSpecSchema, {
      threadId: Bun.randomUUIDv7(),
      provider: Provider.CODEX,
      model: native ? "gpt-6.3-astra" : "gpt-6.1-sol",
      providerProfileId: native ? "" : "fixture",
      cwd: root,
      permissionMode: PermissionMode.FULL_ACCESS,
      localMcpTools: [AgentTool.BROWSER],
      browserOnly: true,
      hasDelegatingBot: true,
    });

    writeFileSync(join(root, "AGENTS.md"), "PRIVATE_PROJECT_INSTRUCTION");

    const model = codexToolModel(
      [
        {
          name: "agent_browser_open",
          arguments: JSON.stringify({ url: "https://example.test", restore: "other-session" }),
        },
        "agent_browser_snapshot",
        null,
        "agent_browser_snapshot",
        null,
      ],
      "mcp__agent_browser",
    );

    const captured: string[] = [];

    const proxy = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (request.headers.has("upgrade")) return new Response(null, { status: 426 });

        if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/responses")
          return new Response(null, { status: 404 });
        const body = await request.text();
        captured.push(body);

        return fetch(new URL("v1/responses", model.url), {
          method: "POST",
          body,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const profile = resolveProfiles([
      {
        kind: "cliproxyapi",
        id: "fixture",
        baseUrl: proxy.url.href,
        apiKey: "fixture",
        providers: ["codex"],
        runtime: { launchArgs: ["-c", "features.image_generation=true"] },
      },
    ]).find((p) => p.config.id === (native ? "native" : "fixture"))!.resolved!;

    const calls: string[] = [];
    const baseUrl = new URL("v1", proxy.url).href;

    const run = async (text: string) => {
      const turnId = Bun.randomUUIDv7();
      const finished = Promise.withResolvers<TurnOutcome>();

      const session = await browserCodexLaunch(
        root,
        { threadId: spec.threadId, model: spec.model, profileId: profile.id },
        profile,
        codex ?? "codex",
        new AbortController().signal,
        async (route) => {
          expect(route.openaiBaseUrl).toBe(baseUrl);

          return { type: "apiKey", apiKey: "fixture" };
        },
      );

      if (native) session.launch.command.push("-c", `openai_base_url="${baseUrl}"`);

      const layer = CodexThreads.layer({
        ...session,
        clientVersion: "test",
        profile: () => profile,
        interact: async () => {
          throw new Error("Unexpected native interaction");
        },
        publish: (event) => {
          if (event.body.case === "turnFinished" && event.turnId === turnId) finished.resolve(event.body.value.outcome);
        },
        callTool: async (call) => {
          calls.push(call.argumentsJson);

          return create(AgentToolResultSchema, { callId: call.callId, content: "allowed" });
        },
        localMcpServers: () => localMcpServers(root, spec),
      }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db"))));

      return Effect.runPromise(
        Effect.gen(function* () {
          const threads = yield* CodexThreads;

          const nativeId = spec.providerThreadId || (yield* threads.create(spec));
          const invalid = { ...spec, providerThreadId: spec.providerThreadId ? "" : Bun.randomUUIDv7() };

          const rejection = yield* Effect.flip(
            threads.startTurn(invalid, Bun.randomUUIDv7(), create(UserInputSchema, { text: "Wrong session" })),
          );

          expect(rejection.message).toBe(
            spec.providerThreadId
              ? "thread was never created on Codex"
              : "This browser session belongs to another Codex thread.",
          );

          yield* threads.startTurn(spec, turnId, create(UserInputSchema, { text }));

          spec.providerThreadId = nativeId;

          return yield* Effect.promise(() => finished.promise);
        }).pipe(Effect.provide(layer), Effect.scoped, Effect.timeout("12 seconds")),
      );
    };

    try {
      expect(await run("Review synthetic booking")).toBe(TurnOutcome.COMPLETED);
      await rejectDowngrade(root, spec);
      expect(await run("Control returned")).toBe(TurnOutcome.COMPLETED);
      expect(calls).toHaveLength(2);
      expect(captured).toHaveLength(5);
      expect(captured[1]).toContain("Local automation denied");

      for (const call of calls) expect(call).toContain("agent_browser_snapshot");
      expect(captured.at(-1)).toContain("Review synthetic booking");
      expect(captured.at(-1)).toContain("Control returned");

      for (const body of captured) {
        expect(body).not.toContain("PRIVATE_PROJECT_INSTRUCTION");
        expect(body).not.toContain("attachment_paths");
        const { tools } = Schema.decodeSync(Schema.fromJsonString(Inference))(body);
        expect(tools.map((t) => t.name).sort()).toEqual([
          "list_mcp_resource_templates",
          "list_mcp_resources",
          "mcp__agent_browser",
          "mcp__canopy_connectors",
          "read_mcp_resource",
        ]);

        const names = (server: string) =>
          tools
            .find((t) => t.name === server)
            ?.tools?.map((t) => t.name)
            .sort();

        expect(names("mcp__agent_browser")).toEqual(["agent_browser_open", "agent_browser_snapshot"]);
        expect(names("mcp__canopy_connectors")).toEqual(["ask_user", "message_delegating_bot"]);
      }
    } finally {
      await proxy.stop(true);
      await model.stop();
    }
  },
  30000,
);

async function rejectDowngrade(root: string, spec: ThreadSpec) {
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));

  const host = new WorkerHost({
    runtime,
    dataDir: root,
    clientVersion: "test",
    cliEnv: { HOME: root, PATH: root },
    deviceHomes: { codex: join(root, "codex"), claude: join(root, "claude") },
    probe: { which: () => null, version: () => undefined, realDirectory: () => undefined },
  });

  try {
    await host.applyConfig(create(WorkerConfigSchema, { version: 1n }));
    expect(
      await host.handleCommand(
        create(CommandSchema, {
          commandId: Bun.randomUUIDv7(),
          kind: {
            case: "startTurn",
            value: {
              thread: { ...spec, browserOnly: false },
              turnId: Bun.randomUUIDv7(),
              input: { text: "Resume" },
            },
          },
        }),
      ),
    ).toMatchObject({ ok: false, errorCode: "BROWSER_ONLY_UNAVAILABLE" });
  } finally {
    await host.close();
    await runtime.dispose();
  }
}
