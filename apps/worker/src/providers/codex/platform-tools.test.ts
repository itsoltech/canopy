import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  ConnectorToolSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
  type ThreadEvent,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Deferred, Effect, Layer, Stream } from "effect";
import { codexToolModel } from "../../bots/fixtures/codex-model.ts";
import { Journal } from "../../journal/index.ts";
import { projectSecretGuard } from "../../runtime/project-secret-guard.ts";
import { platformMcp } from "../mcp-bus.ts";
import { resolveProfiles } from "../profiles.ts";
import { CodexAppServer } from "./app-server.ts";
import { codexAgentBusTools } from "./dynamic-tools.ts";
import { codexAppServerLaunch, codexThreadProvider } from "./launch.ts";
import { codexPermissions, codexTurnPermissions } from "./permissions.ts";
import { CodexThreads } from "./threads.ts";

const temp = tempDirs();

test.skipIf(!Bun.which("codex")).each(["plain", "protected"] as const)(
  "Codex permits shells and rechecks rules during SSH approval in a %s session",
  async (session) => {
    const protectedSession = session === "protected";
    const root = temp("canopy-codex-shell-");
    const home = join(root, "codex-home");
    const cwd = join(root, "work");
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(cwd);
    const local = { name: "thread_shell", arguments: JSON.stringify({ command: "pwd" }) };
    const remote = { name: "ssh_shell", arguments: JSON.stringify({ action: "open", target: "test@example.org" }) };

    // The local compaction request consumes the text response between shell calls.
    const steps = protectedSession
      ? [{ ...local, inputTokens: 250_000 }, null, local, remote, local]
      : [local, remote, local];

    const model = codexToolModel(steps, "mcp__canopy_connectors");

    const profile = resolveProfiles([
      { kind: "cliproxyapi", id: "fixture", baseUrl: model.url, apiKey: "fixture", providers: ["codex"] },
    ]).find((p) => p.config.id === "fixture")!.resolved!;

    const done = Promise.withResolvers<ThreadEvent>();
    const calls: [string, boolean | undefined][] = [];

    const layer = CodexThreads.layer({
      launch: codexAppServerLaunch(
        [profile],
        { PATH: process.env["PATH"], HOME: root, OPENAI_BASE_URL: new URL("v1", model.url).href },
        "codex",
        undefined,
        home,
        {},
        [
          "-c",
          "features.code_mode=false",
          "-c",
          "features.plugins=false",
          "-c",
          "model_auto_compact_token_limit=50000",
        ],
      ),
      clientVersion: "test",
      profile: () => profile,
      publish: (event) => {
        if (event.body.case === "itemCompleted" && event.body.value.item?.content.case === "contextCompaction")
          calls.push(["compact", projectSecretGuard(event.threadId).isReady()]);

        if (event.body.case === "turnFinished") done.resolve(event);
      },
      interact: async () => create(InteractionResponseSchema),
      callTool: async (call, _signal, _admitted, current) => {
        calls.push([call.toolName, current?.()]);

        if (call.toolName === "ssh_shell") {
          mkdirSync(join(home, "rules"));
          writeFileSync(join(home, "rules", "default.rules"), 'prefix_rule(pattern=["ssh"], decision="forbidden")');
          calls.push(["after approval", current?.()]);
        }

        return create(AgentToolResultSchema, { content: "fixture shell reply" });
      },
    }).pipe(Layer.provide(Journal.layer(join(root, "journal.db"))));

    try {
      const event = await Effect.runPromise(
        Effect.gen(function* () {
          const threads = yield* CodexThreads;

          const spec = {
            ...create(ThreadSpecSchema, {
              threadId: crypto.randomUUID(),
              provider: Provider.CODEX,
              cwd,
              model: "gpt-6.1-sol",
              permissionMode: PermissionMode.ASK,
              enableAgentBus: protectedSession,
              projectSecretsConfigured: protectedSession,
            }),
            enableThreadShell: true,
            enableSshShell: true,
          };

          spec.providerThreadId = yield* threads.create(spec);
          yield* threads.startTurn(spec, crypto.randomUUID(), create(UserInputSchema, { text: "Check shell tools" }));

          return yield* Effect.promise(() => done.promise);
        }).pipe(Effect.provide(layer), Effect.timeout("15 seconds")),
      );

      expect(event.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });

      const expected: typeof calls = [
        ["thread_shell", true],
        ["ssh_shell", true],
        ["after approval", false],
      ];

      if (protectedSession) expected.unshift(["thread_shell", true], ["compact", true]);

      expect(calls).toEqual(expected);
      expect(model.requests.at(-1)?.includes("could not verify the Codex shell policy")).toBe(true);
    } finally {
      await model.stop();
    }
  },
  20_000,
);

test.skipIf(!Bun.which("codex"))(
  "full-auto Codex threads dispatch Canopy dynamic tools without native approval",
  async () => {
    const dir = temp("canopy-codex-platform-tools-");
    const names = ["ask_user", "spawn_thread", "send_message", "find_canopy_settings"];
    const model = codexToolModel(names);
    const received: string[] = [];

    const profile = resolveProfiles([
      { kind: "cliproxyapi", id: "fixture", baseUrl: model.url, apiKey: "fixture", providers: ["codex"] },
    ]).find((p) => p.config.id === "fixture")!.resolved!;

    const launch = codexAppServerLaunch(
      [profile],
      { PATH: process.env["PATH"] ?? "", HOME: dir },
      "codex",
      undefined,
      dir,
    );

    const layer = CodexAppServer.layer({
      launch,
      clientVersion: "test",
      onServerRequest: async (request) => {
        if (request.method !== "item/tool/call") throw new Error(`Unexpected native approval: ${request.method}`);
        received.push(request.params.tool);

        return { contentItems: [{ type: "inputText", text: "GATEWAY_APPROVAL_RESULT" }], success: true };
      },
    });

    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const server = yield* CodexAppServer;
          const done = yield* Deferred.make<void>();
          yield* Effect.forkScoped(
            server.notifications.pipe(
              Stream.runForEach((event) =>
                event.method === "turn/completed" ? Deferred.succeed(done, undefined) : Effect.void,
              ),
            ),
          );

          const started = yield* server.request("thread/start", {
            model: "gpt-6.1-sol",
            ...codexThreadProvider(profile),
            cwd: dir,
            ...codexPermissions(PermissionMode.FULL_AUTO),
            dynamicTools: codexAgentBusTools(0),
            config: { project_doc_max_bytes: 0, "features.code_mode": false },
            ephemeral: true,
          });

          yield* server.request("turn/start", {
            threadId: started.thread.id,
            input: [{ type: "text", text: "Use the Canopy tools", text_elements: [] }],
            ...codexTurnPermissions(PermissionMode.FULL_AUTO),
          });
          yield* Deferred.await(done);
        }).pipe(Effect.provide(layer), Effect.scoped, Effect.timeout("15 seconds")),
      );
      expect(received).toEqual(names);
      expect(model.requests.at(-1)).toContain("GATEWAY_APPROVAL_RESULT");
      expect(model.requests.join("\n")).not.toContain("approval policy is never");
    } finally {
      await model.stop();
    }
  },
  20_000,
);

test.skipIf(!Bun.which("codex"))(
  "Codex forwards both the connector image and its reference metadata to the model",
  async () => {
    const dir = temp("canopy-codex-connector-image-");

    const tool = create(ConnectorToolSchema, {
      name: "fixture_preview",
      accountId: "fixture",
      inputSchemaJson: '{"type":"object"}',
    });

    const image = {
      type: "image",
      mimeType: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    };

    const structuredContent = { references: [{ id: "synthetic-reference" }] };
    const model = codexToolModel([tool.name], "mcp__canopy_connectors");

    const mcp = platformMcp({
      threadId: "fixture-thread",
      depth: 0,
      agentBus: false,
      connectorTools: [tool],
      turnId: () => "fixture-turn",
      callTool: async () =>
        create(AgentToolResultSchema, {
          content: JSON.stringify({ content: [], structuredContent }),
          resultJson: JSON.stringify({ content: [image], structuredContent }),
        }),
    });

    try {
      const profile = resolveProfiles([
        { kind: "cliproxyapi", id: "fixture", baseUrl: model.url, apiKey: "fixture", providers: ["codex"] },
      ]).find((p) => p.config.id === "fixture")!.resolved!;

      const layer = CodexAppServer.layer({
        launch: codexAppServerLaunch(
          [profile],
          { PATH: process.env["PATH"] ?? "", HOME: dir },
          "codex",
          undefined,
          dir,
        ),
        clientVersion: "test",
        onServerRequest: async (request) => {
          throw new Error(`Unexpected native request: ${request.method}`);
        },
      });

      await Effect.runPromise(
        Effect.gen(function* () {
          const server = yield* CodexAppServer;
          const done = yield* Deferred.make<void>();
          yield* Effect.forkScoped(
            server.notifications.pipe(
              Stream.runForEach((event) =>
                event.method === "turn/completed" ? Deferred.succeed(done, undefined) : Effect.void,
              ),
            ),
          );

          const started = yield* server.request("thread/start", {
            model: "gpt-6.1-sol",
            ...codexThreadProvider(profile),
            cwd: dir,
            ...codexPermissions(PermissionMode.FULL_AUTO),
            config: {
              "features.code_mode": false,
              mcp_servers: {
                canopy_connectors: {
                  url: mcp.server.url,
                  http_headers: Object.fromEntries(mcp.server.headers.map(({ name, value }) => [name, value])),
                  default_tools_approval_mode: "approve",
                  required: true,
                },
              },
            },
            ephemeral: true,
          });

          yield* server.request("turn/start", {
            threadId: started.thread.id,
            input: [{ type: "text", text: "Read the fixture reference", text_elements: [] }],
            ...codexTurnPermissions(PermissionMode.FULL_AUTO),
          });
          yield* Deferred.await(done);
        }).pipe(Effect.provide(layer), Effect.scoped, Effect.timeout("15 seconds")),
      );

      const input = model.requests.at(-1) ?? "";
      expect(input.includes("synthetic-reference")).toBe(true);
      expect(input.includes('"type":"input_image"')).toBe(true);
      expect(input.includes(`data:image/png;base64,${image.data}`)).toBe(true);
    } finally {
      mcp.close();
      await model.stop();
    }
  },
  20_000,
);
