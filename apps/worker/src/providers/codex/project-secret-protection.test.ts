import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadSecretDeliverySchema,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
  type ThreadEvent,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import type { JsonObject } from "@canopy/domain";
import { Effect, Layer, Schema } from "effect";
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Journal } from "../../journal/index.ts";
import { bindProjectSecretFilter, projectSecretGuard } from "../../runtime/project-secret-guard.ts";
import { ThreadSecretFiles } from "../../runtime/thread-secrets.ts";
import { resolveProfiles } from "../profiles.ts";
import { codexAppServerLaunch, codexThreadLaunchArgs } from "./launch.ts";
import { CodexThreads } from "./threads.ts";

const temp = tempDirs();
const isWindows = process.platform === "win32";
const curl = isWindows ? Bun.which("curl.exe") : Bun.which("curl");
const codex = process.env["CANOPY_LIVE_CODEX_BIN"] ?? Bun.which(isWindows ? "codex.exe" : "codex");

if (process.env["CANOPY_TEST_REQUIRE_CODEX"] === "1" && (!codex || !curl))
  throw new Error("Codex CLI and curl are required for project secret protection tests.");

const ModelInput = Schema.Struct({
  input: Schema.Array(Schema.Struct({ type: Schema.String, output: Schema.optionalKey(Schema.Json) })),
});

function outputs(body: string | undefined) {
  if (!body) return "";

  return JSON.stringify(
    Schema.decodeUnknownSync(ModelInput)(JSON.parse(body)).input.flatMap((item) =>
      item.type.endsWith("_call_output") ? [item.output] : [],
    ),
  );
}

const functionCall = (name: string, args: Record<string, string | number>) => ({
  type: "function_call",
  name,
  arguments: JSON.stringify(args),
});

function psQuote(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

function shQuote(value: string) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function readFileCommand(file: string, suffix: string) {
  if (isWindows) return `Write-Host -NoNewline ((Get-Content -Raw -LiteralPath ${psQuote(file)}) + ${psQuote(suffix)})`;

  return `cat ${shQuote(file)}; printf ${shQuote(suffix)}`;
}

function toolSteps(mode: "classic" | "code", payloadFile: string) {
  if (mode === "code") {
    const cmd = isWindows
      ? `Get-Content -Raw -LiteralPath ${psQuote(payloadFile)}; Start-Sleep -Seconds 2; Write-Output end`
      : `cat ${shQuote(payloadFile)}; sleep 2; echo end`;

    return [
      () => ({
        type: "custom_tool_call",
        name: "exec",
        input: `text(await tools.exec_command({cmd:${JSON.stringify(cmd)},yield_time_ms:1000}));`,
      }),
    ];
  }

  if (isWindows) {
    return [
      () => functionCall("exec_command", { cmd: readFileCommand(payloadFile, " PUBLIC_COMPLETE") }),
      () =>
        functionCall("exec_command", {
          cmd: `Write-Output ((Get-Content -Raw -LiteralPath ${psQuote(payloadFile)}) + ' PUBLIC_START'); Start-Sleep -Seconds 2; Write-Output ((Get-Content -Raw -LiteralPath ${psQuote(payloadFile)}) + ' PUBLIC_POLL'); Start-Sleep -Seconds 4`,
          yield_time_ms: 1000,
        }),
      (body: string) =>
        functionCall("write_stdin", {
          session_id: Number(/Process running with session ID (\d+)/.exec(outputs(body))?.[1]),
          chars: "",
          yield_time_ms: 3000,
        }),
      () =>
        functionCall("exec_command", {
          cmd: `[Console]::Error.WriteLine((Get-Content -Raw -LiteralPath ${psQuote(payloadFile)}) + 'Operation not permitted'); exit 1`,
        }),
    ];
  }

  return [
    () => functionCall("exec_command", { cmd: readFileCommand(payloadFile, " PUBLIC_COMPLETE") }),
    () =>
      functionCall("exec_command", {
        cmd: `cat ${shQuote(payloadFile)}; printf " PUBLIC_START"; sleep 2; cat ${shQuote(payloadFile)}; printf " PUBLIC_POLL"; sleep 4`,
        yield_time_ms: 1000,
      }),
    (body: string) =>
      functionCall("write_stdin", {
        session_id: Number(/Process running with session ID (\d+)/.exec(outputs(body))?.[1]),
        chars: "",
        yield_time_ms: 3000,
      }),
    () =>
      functionCall("exec_command", {
        cmd: `cat ${shQuote(payloadFile)} >&2; echo "Operation not permitted" >&2; exit 1`,
      }),
  ];
}

function mockModel(steps: readonly ((body: string) => JsonObject)[], grant: () => Promise<void>, grantOnRequest = 2) {
  const requests: string[] = [];
  const keys: (string | null)[] = [];
  const encodings: (string | null)[] = [];
  const accountHeaders: (string | null)[] = [];
  let upgrades = 0;
  let modelsLookups = 0;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);

      if (request.headers.has("upgrade")) upgrades++;

      if (request.method === "GET" && url.pathname.endsWith("/models")) {
        modelsLookups++;

        return Response.json({ models: [] });
      }

      if (request.method !== "POST" || !url.pathname.endsWith("/responses")) return new Response(null, { status: 404 });
      const body = await request.text();
      const i = requests.push(body);
      keys.push(request.headers.get("authorization"));
      encodings.push(request.headers.get("content-encoding"));
      accountHeaders.push(request.headers.get("chatgpt-account-id"));

      if (i === grantOnRequest) await grant();
      const call = steps[i - grantOnRequest]?.(body);

      const item = call
        ? { ...call, id: `fixture-tool-${i}`, call_id: `call-${i}` }
        : {
            type: "message",
            id: "answer",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: "Done", annotations: [] }],
          };

      const frames = [
        { type: "response.output_item.done", output_index: 0, item },
        {
          type: "response.completed",
          response: {
            id: `fixture-response-${i}`,
            status: "completed",
            output: [item],
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          },
        },
      ];

      return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });

  return {
    url: server.url.href,
    origin: server.url.origin,
    requests,
    keys,
    encodings,
    accountHeaders,
    upgrades: () => upgrades,
    modelsLookups: () => modelsLookups,
    stop: () => server.stop(true),
  };
}

function syntheticChatgptJwt(accountId: string, userId: string): string {
  const encode = (value: JsonObject) => Buffer.from(JSON.stringify(value)).toString("base64url");

  return `${encode({ alg: "none" })}.${encode({
    email: "codex-fixture@example.invalid",
    exp: Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": {
      chatgpt_account_id: accountId,
      chatgpt_user_id: userId,
      chatgpt_plan_type: "plus",
    },
  })}.fictional`;
}

function baseProcessEnv(homeDir: string) {
  if (isWindows) return { ...process.env, HOME: homeDir };

  return { PATH: process.env["PATH"], HOME: homeDir };
}

for (const mode of ["classic", "code"] as const)
  test.skipIf(!codex || !curl)(
    `Codex ${mode} model requests redact protected shell results before upstream inference`,
    async () => {
      const dir = temp("canopy-codex-project-secret-");
      const cwd = join(dir, "project");
      const nextCwd = join(dir, "new-worktree");
      mkdirSync(cwd);
      mkdirSync(nextCwd);

      const spec = create(ThreadSpecSchema, {
        threadId: crypto.randomUUID(),
        provider: Provider.CODEX,
        cwd: mode === "classic" ? cwd : nextCwd,
        model: mode === "classic" ? "gpt-5.5" : "gpt-6.1-sol",
        permissionMode: PermissionMode.FULL_AUTO,
        enableAgentBus: true,
        enableWorktreeSwitch: true,
        projectSecretsConfigured: mode === "code",
      });

      const ordinaryTurnId = crypto.randomUUID();
      const turnId = crypto.randomUUID();
      const nextTurnId = crypto.randomUUID();
      const guard = () => projectSecretGuard(spec.threadId);
      const synthetic = `SYNTHETIC_CODEX_${crypto.randomUUID()}`;
      const payloadFile = join(cwd, "payload");
      const values = new Set<string>();

      const unbind = bindProjectSecretFilter(spec.threadId, {
        values: () => values,
        retains: (id) => id === turnId && values.size > 0,
        fence: () => rmSync(payloadFile, { force: true }),
      });

      const admitted = Promise.withResolvers<void>();
      const ordinary = Promise.withResolvers<ThreadEvent>();
      const end = Promise.withResolvers<ThreadEvent>();
      const next = Promise.withResolvers<ThreadEvent>();
      const replacements: string[] = [];
      let mark: (() => Promise<boolean>) | undefined;

      const model = mockModel(toolSteps(mode, payloadFile), async () => {
        await admitted.promise;

        if (!guard().isReady() || !(await mark?.())) return;
        values.add(synthetic);
        writeFileSync(payloadFile, synthetic, { mode: 0o600 });
      });

      const profile = resolveProfiles([
        {
          id: "mock",
          kind: "cliproxyapi",
          baseUrl: model.url,
          apiKey: "fixture",
          providers: ["codex"],
          ...(mode === "code" && { codex: { supportsWebsockets: true, wireApi: "responses", extraHeaders: {} } }),
        },
      ]).find((entry) => entry.config.id === "mock")!.resolved!;

      const layer = CodexThreads.layer({
        launch: codexAppServerLaunch(
          [profile],
          baseProcessEnv(dir),
          codex!,
          undefined,
          dir,
          {},
          codexThreadLaunchArgs([
            "-c",
            "features.plugins=false",
            ...(mode === "code" ? ["-c", "features.code_mode_only=true"] : []),
          ]),
        ),
        clientVersion: "test",
        profile: () => profile,
        publish: (event) => {
          if (event.turnId === ordinaryTurnId && event.body.case === "turnFinished") ordinary.resolve(event);

          if (event.turnId === turnId && event.body.case === "turnStarted") admitted.resolve();

          if (event.turnId === turnId && event.body.case === "turnFinished") end.resolve(event);

          if (event.turnId === nextTurnId && event.body.case === "turnFinished") next.resolve(event);

          if (event.body.case === "threadReady" && event.body.value.replacesProviderThreadId)
            replacements.push(event.body.value.replacesProviderThreadId);
        },
        interact: async () => create(InteractionResponseSchema, { allow: false }),
        callTool: async () => create(AgentToolResultSchema, { isError: true }),
      }).pipe(Layer.provideMerge(Journal.layer(join(dir, "journal.db"))));

      const continueThread = Effect.gen(function* () {
        const threads = yield* CodexThreads;
        values.clear();

        if (mode === "classic") spec.projectSecretsConfigured = false;
        yield* threads.startTurn(
          { ...spec, cwd: nextCwd },
          nextTurnId,
          create(UserInputSchema, { text: "Continue from the safe session." }),
        );

        return yield* Effect.promise(() => next.promise);
      });

      try {
        const finished = await Effect.runPromise(
          Effect.gen(function* () {
            const threads = yield* CodexThreads;
            const journal = yield* Journal;
            mark = () => Effect.runPromise(journal.markProjectSecretTurn(spec.threadId, turnId));
            spec.providerThreadId = yield* threads.create(spec);

            yield* threads.startTurn(
              spec,
              ordinaryTurnId,
              create(UserInputSchema, { text: "Before the first project secret grant." }),
            );
            const first = yield* Effect.promise(() => ordinary.promise);

            expect(first.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });
            expect(guard().isReady()).toBe(spec.projectSecretsConfigured);
            // Classic enables protection in place; code mode moves an already protected session.
            spec.projectSecretsConfigured = true;
            spec.cwd = cwd;

            yield* threads.startTurn(spec, turnId, create(UserInputSchema, { text: "Read the fixture" }));
            const finished = yield* Effect.promise(() => end.promise);

            if (mode === "classic") {
              expect(guard().isReady()).toBe(false);
              expect(values.size).toBe(1);
              expect((yield* continueThread).body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });
            }

            return finished;
          }).pipe(Effect.provide(layer), Effect.timeout("45 seconds")),
        );

        expect(finished.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });

        if (mode === "code") {
          expect(values.size).toBe(1);

          const resumed = await Effect.runPromise(
            continueThread.pipe(Effect.provide(layer), Effect.timeout("20 seconds")),
          );

          expect(resumed.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });
        }

        expect(guard().isReady()).toBe(false);
        expect(replacements).toEqual([spec.providerThreadId]);
        expect(model.requests).toHaveLength(mode === "classic" ? 7 : 4);
        expect(model.upgrades()).toBe(0);
        expect(model.keys.every((key) => key === "Bearer fixture")).toBe(true);
        expect(model.requests.every((request) => !request.includes(synthetic))).toBe(true);
        expect(outputs(model.requests.at(-2)).includes("[REDACTED]")).toBe(true);
        expect(outputs(model.requests.at(-1))).toBe("[]");
        expect(model.requests.at(-1)).toContain("Continue from the safe session.");
        const expectedNextCwd = isWindows ? realpathSync.native(nextCwd) : nextCwd;
        expect(model.requests.at(-1)).toContain(JSON.stringify(expectedNextCwd).slice(1, -1));
        expect(model.requests[1]).toContain("Before the first project secret grant.");

        if (mode === "classic") {
          expect(outputs(model.requests[2])).toContain("A project secret was redacted from the tool result.");
          expect(outputs(model.requests[2])).toContain("[REDACTED] PUBLIC_COMPLETE");
          expect(outputs(model.requests[3])).toContain("[REDACTED] PUBLIC_START");
          expect(outputs(model.requests[4])).toContain("[REDACTED] PUBLIC_POLL");
          expect(outputs(model.requests[5])).toContain("[REDACTED]Operation not permitted");
        }
      } finally {
        unbind();
        admitted.resolve();
        await model.stop();
      }
    },
    60_000,
  );

for (const authMethod of ["chatgpt", "apikey"] as const)
  test.skipIf(!codex || !curl)(
    `Codex native (${authMethod}) protects a project secret file outside cwd and retires the session`,
    async () => {
      const dir = temp(`canopy-codex-native-secret-${authMethod}-`);
      const cwd = join(dir, "project");
      const home = join(dir, "codex-home");
      const dataDir = join(dir, "worker-data");
      mkdirSync(cwd);
      mkdirSync(home);
      mkdirSync(dataDir);

      const files = new ThreadSecretFiles(dataDir);

      const spec = create(ThreadSpecSchema, {
        threadId: crypto.randomUUID(),
        provider: Provider.CODEX,
        cwd,
        model: "gpt-5.5",
        permissionMode: PermissionMode.FULL_AUTO,
        enableAgentBus: true,
        projectSecretsConfigured: true,
      });

      const turnId = crypto.randomUUID();
      const nextTurnId = crypto.randomUUID();
      const synthetic = `SYNTHETIC_NATIVE_${authMethod.toUpperCase()}_${crypto.randomUUID()}`;
      const accountId = crypto.randomUUID();
      const userId = crypto.randomUUID();
      const token = syntheticChatgptJwt(accountId, userId);

      const admitted = Promise.withResolvers<void>();
      const end = Promise.withResolvers<ThreadEvent>();
      const next = Promise.withResolvers<ThreadEvent>();
      const replacements: string[] = [];
      let secretFile = "";
      let mark: (() => Promise<boolean>) | undefined;

      const model = mockModel(
        [() => functionCall("exec_command", { cmd: readFileCommand(secretFile, " NATIVE_PUBLIC") })],
        async () => {
          await admitted.promise;
          files.beginProjectTurn(spec.threadId, turnId);
          expect(projectSecretGuard(spec.threadId).isReady()).toBe(true);
          const marked = await mark?.();
          expect(marked).toBe(true);

          const receipt = files.apply(
            create(ThreadSecretDeliverySchema, {
              threadId: spec.threadId,
              turnId,
              requestId: crypto.randomUUID(),
              revision: 1,
              cwd,
              value: synthetic,
              expiresAt: timestampFromDate(new Date(Date.now() + 60_000)),
            }),
          );

          expect(receipt.applied).toBe(true);
          secretFile = receipt.file;
          expect(existsSync(secretFile)).toBe(true);
        },
        1,
      );

      if (authMethod === "chatgpt") {
        writeFileSync(
          join(home, "auth.json"),
          JSON.stringify({
            auth_mode: "chatgpt",
            OPENAI_API_KEY: null,
            tokens: { id_token: token, access_token: token, refresh_token: "synthetic_refresh", account_id: accountId },
            last_refresh: new Date().toISOString(),
          }),
          { mode: 0o600 },
        );
        writeFileSync(
          join(home, "config.toml"),
          [
            'cli_auth_credentials_store = "file"',
            `openai_base_url = ${JSON.stringify(`${model.origin}/v1`)}`,
            `chatgpt_base_url = ${JSON.stringify(`${model.origin}/backend-api`)}`,
            "features.plugins = false",
            "features.apps = false",
            "analytics.enabled = false",
          ].join("\n"),
        );
      } else {
        writeFileSync(
          join(home, "auth.json"),
          JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "sk-synthetic-native-fixture" }),
          { mode: 0o600 },
        );
        writeFileSync(
          join(home, "config.toml"),
          [
            'cli_auth_credentials_store = "file"',
            "features.plugins = false",
            "features.apps = false",
            "analytics.enabled = false",
          ].join("\n"),
        );
      }

      const nativeProfile = resolveProfiles([], ["codex"]).find(
        (entry) => entry.resolved?.kind === "native",
      )!.resolved!;

      const env = {
        ...baseProcessEnv(dir),
        OPENAI_API_KEY: authMethod === "apikey" ? "sk-synthetic-native-fixture" : "",
        OPENAI_BASE_URL: authMethod === "apikey" ? `${model.origin}/v1` : "",
        CODEX_API_KEY: "",
        CODEX_ACCESS_TOKEN: "",
      };

      const layer = CodexThreads.layer({
        launch: codexAppServerLaunch(
          [nativeProfile],
          env,
          codex!,
          undefined,
          home,
          {},
          codexThreadLaunchArgs(["-c", "features.plugins=false"]),
        ),
        clientVersion: "test",
        profile: () => nativeProfile,
        publish: (event) => {
          if (event.turnId === turnId && event.body.case === "turnStarted") admitted.resolve();

          if (event.turnId === turnId && event.body.case === "turnFinished") end.resolve(event);

          if (event.turnId === nextTurnId && event.body.case === "turnFinished") next.resolve(event);

          if (event.body.case === "threadReady" && event.body.value.replacesProviderThreadId)
            replacements.push(event.body.value.replacesProviderThreadId);
        },
        interact: async () => create(InteractionResponseSchema, { allow: false }),
        callTool: async () => create(AgentToolResultSchema, { isError: true }),
      }).pipe(Layer.provideMerge(Journal.layer(join(dir, "journal.db"))));

      try {
        await Effect.runPromise(
          Effect.gen(function* () {
            const threads = yield* CodexThreads;
            const journal = yield* Journal;
            mark = () => Effect.runPromise(journal.markProjectSecretTurn(spec.threadId, turnId));
            spec.providerThreadId = yield* threads.create(spec);

            yield* threads.startTurn(spec, turnId, create(UserInputSchema, { text: "Read the project secret file" }));
            const finished = yield* Effect.promise(() => end.promise);
            expect(finished.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });

            files.finishProjectTurn(spec.threadId, turnId);
            expect(existsSync(secretFile)).toBe(false);
            expect(projectSecretGuard(spec.threadId).isReady()).toBe(false);

            yield* threads.startTurn(
              spec,
              nextTurnId,
              create(UserInputSchema, { text: "Continue after native secret turn" }),
            );
            const continued = yield* Effect.promise(() => next.promise);
            expect(continued.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });
          }).pipe(Effect.provide(layer), Effect.timeout("45 seconds")),
        );

        expect(replacements).toEqual([spec.providerThreadId]);
        expect(model.requests).toHaveLength(3);
        expect(model.upgrades()).toBe(0);
        // Relay decodes zstd and forwards plain JSON without Content-Encoding
        expect(model.encodings.every((encoding) => encoding === null)).toBe(true);
        expect(model.requests.every((request) => !request.includes(synthetic))).toBe(true);
        expect(outputs(model.requests[1])).toContain("[REDACTED] NATIVE_PUBLIC");
        expect(outputs(model.requests[2])).toBe("[]");
        expect(model.requests[2]).toContain("Continue after native secret turn");

        if (authMethod === "chatgpt") {
          expect(model.keys.every((key) => key === `Bearer ${token}`)).toBe(true);
          expect(model.accountHeaders.every((header) => header === accountId)).toBe(true);
        } else {
          expect(model.keys.every((key) => key === "Bearer sk-synthetic-native-fixture")).toBe(true);
          expect(model.accountHeaders.every((header) => header === null)).toBe(true);
        }
      } finally {
        admitted.resolve();
        files.close();
        await model.stop();
      }
    },
    60_000,
  );
