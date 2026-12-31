import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  RewindThreadSchema,
  ThreadSecretDeliverySchema,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
  type ThreadEvent,
} from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer, Schema } from "effect";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { Journal } from "../../journal/index.ts";
import { bindProjectSecretFilter, projectSecretGuard } from "../../runtime/project-secret-guard.ts";
import { ThreadSecretFiles } from "../../runtime/thread-secrets.ts";
import { resolveProfiles } from "../profiles.ts";
import { codexAppServerLaunch, codexThreadLaunchArgs } from "./launch.ts";
import { CodexThreads } from "./threads.ts";

const windows = process.platform === "win32";
const codex = process.env["CANOPY_LIVE_CODEX_BIN"] ?? (windows ? undefined : Bun.which("codex"));
const busyHomes = new Set<string>();

const windowsBusyCode = Schema.is(Schema.Literals(["EBUSY", "EPERM", "ENOTEMPTY"]));

async function tryRemoveWindowsFixture(dir: string, deadline?: number): Promise<boolean> {
  if (!windows) return true;

  try {
    await rm(dir, { recursive: true, force: true });
    busyHomes.delete(dir);

    return true;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && windowsBusyCode(error.code))) throw error;

    if (deadline !== undefined && performance.now() >= deadline) throw error;
    busyHomes.add(dir);

    return false;
  }
}

async function removeWindowsFixture(dir: string) {
  if (!windows) return;

  const limit = performance.now() + 3_000;
  let delayMs = 100;

  while (!(await tryRemoveWindowsFixture(dir))) {
    if (performance.now() >= limit) return;
    await Bun.sleep(delayMs);
    delayMs = Math.min(delayMs * 2, 500);
  }
}

// Windows may still hold a home briefly after app-server and its children exit. Retry busy homes
// before tempDirs' synchronous cleanup, without masking the test result in its finally block.
if (windows)
  afterAll(async () => {
    const deadline = performance.now() + 30_000;
    let delayMs = 100;

    while (busyHomes.size) {
      for (const dir of busyHomes) await tryRemoveWindowsFixture(dir, deadline);

      if (busyHomes.size) {
        await Bun.sleep(delayMs);
        delayMs = Math.min(delayMs * 2, 500);
      }
    }
  }, 40_000);

const temp = tempDirs();

if (process.env["CANOPY_TEST_REQUIRE_CODEX"] === "1" && !codex)
  throw new Error("Set CANOPY_LIVE_CODEX_BIN to the verified Codex executable.");

function fixtureEnv(home: string) {
  const system = /^(?:PATH|SystemRoot|ComSpec|PATHEXT|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|ProgramFiles)$/i;

  return { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => system.test(name))), HOME: home };
}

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

// Collect the second chunk and wait for the shell to release its working directory before switching worktrees.
function finishCommand(body: string) {
  return functionCall("write_stdin", {
    session_id: Number(/Process running with session ID (\d+)/.exec(outputs(body))?.[1]),
    chars: "",
    yield_time_ms: 10_000,
  });
}

function toolSteps(mode: "classic" | "code", payload: string) {
  if (windows) return windowsToolSteps(mode, payload);
  const read = unixRead(payload);

  if (mode === "code")
    return [
      () => ({
        type: "custom_tool_call",
        name: "exec",
        input: `text(await tools.exec_command(${JSON.stringify({ cmd: `${read}; sleep 2; echo end`, yield_time_ms: 1000 })}));`,
      }),
    ];

  return [
    () => functionCall("exec_command", { cmd: `${read}; printf " PUBLIC_COMPLETE"` }),
    () =>
      functionCall("exec_command", {
        cmd: `${read}; printf " PUBLIC_START"; sleep 2; ${read}; printf " PUBLIC_POLL"`,
        yield_time_ms: 1000,
      }),
    finishCommand,
    () => functionCall("exec_command", { cmd: `${read} >&2; echo "Operation not permitted" >&2; exit 1` }),
  ];
}

function unixRead(path: string) {
  return `cat '${path.replaceAll("'", "'\\''")}'`;
}

function windowsRead(path: string) {
  const data = Buffer.from(path, "utf16le").toString("base64");

  return `Get-Content -Raw -LiteralPath ([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${data}')))`;
}

function windowsToolSteps(mode: "classic" | "code", path: string) {
  const read = windowsRead(path);

  if (mode === "code")
    return [
      () => ({
        type: "custom_tool_call",
        name: "exec",
        input: `text(await tools.exec_command(${JSON.stringify({ cmd: `${read}; Start-Sleep -Seconds 2; Write-Output end`, yield_time_ms: 1000 })}));`,
      }),
    ];

  return [
    () => functionCall("exec_command", { cmd: `Write-Host -NoNewline ((${read}) + ' PUBLIC_COMPLETE')` }),
    () =>
      functionCall("exec_command", {
        cmd: `Write-Output ((${read}) + ' PUBLIC_START'); Start-Sleep -Seconds 2; Write-Output ((${read}) + ' PUBLIC_POLL')`,
        yield_time_ms: 1000,
      }),
    finishCommand,
    () =>
      functionCall("exec_command", {
        cmd: `[Console]::Error.WriteLine((${read}) + 'Operation not permitted'); exit 1`,
      }),
  ];
}

function mockModel(
  steps: ReturnType<typeof toolSteps>,
  grant: () => Promise<void>,
  options: { readonly grantRequest?: number; readonly accountId?: string; readonly resumeRequest?: number } = {},
) {
  const requests: string[] = [];
  const keys: (string | null)[] = [];
  const accounts: (string | null)[] = [];
  let upgrades = 0;
  const grantRequest = options.grantRequest ?? 2;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      if (request.headers.has("upgrade")) upgrades++;
      const { pathname, host } = new URL(request.url);

      if (request.method === "GET" && pathname.endsWith("/models")) return Response.json({ models: [] });

      if (request.method === "GET" && pathname.endsWith("/accounts/check") && options.accountId)
        return Response.json({
          accounts: [
            {
              id: options.accountId,
              workspace_backend_origin: `https://${host}`,
              account_routing_override: "NO_CONSTRAINT",
            },
          ],
        });

      if (request.method !== "POST" || pathname !== "/v1/responses") return new Response(null, { status: 404 });
      const body = await request.text();
      const i = requests.push(body);
      keys.push(request.headers.get("authorization"));
      accounts.push(request.headers.get("chatgpt-account-id"));

      if (i === grantRequest) await grant();

      const call =
        i === options.resumeRequest
          ? functionCall("exec_command", { cmd: "echo AFTER_RESUME_OUTPUT" })
          : steps[i - grantRequest]?.(body);

      const item = call
        ? { ...call, id: `fixture-tool-${i}`, call_id: `call-${i}` }
        : {
            type: "message",
            id: "answer",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: `Fixture answer ${i}`, annotations: [] }],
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

  return { url: server.url, requests, keys, accounts, upgrades: () => upgrades, stop: () => server.stop(true) };
}

for (const mode of ["classic", "code"] as const)
  test.skipIf(!codex)(
    `Codex ${mode} keeps its history after a project secret and redacts replayed tool results`,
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
      const afterRewindId = crypto.randomUUID();
      const coldId = crypto.randomUUID();
      const coldEnd = Promise.withResolvers<ThreadEvent>();
      const guard = () => projectSecretGuard(spec.threadId);
      const synthetic = `SYNTHETIC_CODEX_${crypto.randomUUID()}`;
      const files = new ThreadSecretFiles(join(dir, "worker"));

      const delivery = create(ThreadSecretDeliverySchema, {
        requestId: crypto.randomUUID(),
        threadId: spec.threadId,
        turnId,
        revision: 1,
        value: synthetic,
        cwd,
        expiresAt: timestampFromDate(new Date(Date.now() + 60_000)),
      });

      const payload = join(files.root, spec.threadId, delivery.requestId);

      const admitted = Promise.withResolvers<void>();
      const ordinary = Promise.withResolvers<ThreadEvent>();
      const end = Promise.withResolvers<ThreadEvent>();
      const next = Promise.withResolvers<ThreadEvent>();
      let polledExitCode: number | undefined;
      const afterRewind = Promise.withResolvers<ThreadEvent>();
      const replacements: string[] = [];
      let mark: (() => boolean) | undefined;
      let unbind: (() => void) | undefined;

      const model = mockModel(
        toolSteps(mode, payload),
        async () => {
          await admitted.promise;
          files.beginProjectTurn(spec.threadId, turnId);
          expect(files.apply(delivery, mark)).toMatchObject({ applied: true, file: payload });
        },
        { resumeRequest: mode === "classic" ? 8 : 6 },
      );

      const profile = resolveProfiles([
        {
          id: "mock",
          kind: "cliproxyapi",
          baseUrl: model.url.href,
          apiKey: "fixture",
          providers: ["codex"],
          ...(mode === "code" && { codex: { supportsWebsockets: true, wireApi: "responses", extraHeaders: {} } }),
        },
      ]).find((entry) => entry.config.id === "mock")!.resolved!;

      const layer = CodexThreads.layer({
        launch: codexAppServerLaunch(
          [profile],
          fixtureEnv(dir),
          codex!,
          undefined,
          dir,
          {},
          codexThreadLaunchArgs(mode === "code" ? ["-c", "features.code_mode_only=true"] : []),
        ),
        clientVersion: "test",
        profile: () => profile,
        publish: (event) => {
          const content = event.body.case === "itemCompleted" && event.body.value.item?.content;

          if (
            event.turnId === turnId &&
            content &&
            content.case === "commandExecution" &&
            content.value.command.includes("PUBLIC_START")
          )
            polledExitCode = content.value.exitCode;

          if (event.turnId === coldId && event.body.case === "turnFinished") coldEnd.resolve(event);

          if (event.turnId === ordinaryTurnId && event.body.case === "turnFinished") ordinary.resolve(event);

          if (event.turnId === turnId && event.body.case === "turnStarted") admitted.resolve();

          if (event.turnId === turnId && event.body.case === "turnFinished") end.resolve(event);

          if (event.turnId === nextTurnId && event.body.case === "turnFinished") next.resolve(event);

          if (event.turnId === afterRewindId && event.body.case === "turnFinished") afterRewind.resolve(event);

          if (event.body.case === "threadReady" && event.body.value.replacesProviderThreadId)
            replacements.push(event.body.value.replacesProviderThreadId);
        },
        interact: async () => create(InteractionResponseSchema, { allow: false }),
        callTool: async () => create(AgentToolResultSchema, { isError: true }),
      }).pipe(Layer.provideMerge(Journal.layer(join(dir, "journal.db"))));

      const continueThread = Effect.gen(function* () {
        const threads = yield* CodexThreads;
        files.finishProjectTurn(spec.threadId, turnId);
        expect(existsSync(payload)).toBe(false);
        // Simulate the end of the drain window without waiting for the real-time cleanup timer.
        unbind = bindProjectSecretFilter(spec.threadId, {
          values: () => [],
          retains: () => false,
          fence: () => {},
        });

        if (mode === "classic") spec.projectSecretsConfigured = false;
        yield* threads.startTurn(
          { ...spec, cwd: mode === "classic" ? nextCwd : cwd },
          nextTurnId,
          create(UserInputSchema, { text: "Continue the original conversation." }),
        );

        return yield* Effect.promise(() => next.promise);
      });

      try {
        const finished = await Effect.runPromise(
          Effect.gen(function* () {
            const threads = yield* CodexThreads;
            const journal = yield* Journal;
            mark = () => Effect.runSync(journal.markProjectSecretTurn(spec.threadId, turnId));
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

            if (mode === "classic") expect(polledExitCode).toBe(0);

            expect((yield* continueThread).body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });

            if (mode === "code") {
              const rewind = create(RewindThreadSchema, { thread: spec, restoreProviderThreadId: crypto.randomUUID() });
              const error = yield* threads.rewind(rewind).pipe(Effect.flip);
              expect(error.operation).toBe("restore rewind");
              yield* threads.startTurn(
                spec,
                afterRewindId,
                create(UserInputSchema, { text: "Continue after failed rewind." }),
              );
              expect((yield* Effect.promise(() => afterRewind.promise)).body.value).toMatchObject({
                outcome: TurnOutcome.COMPLETED,
              });
            }

            return finished;
          }).pipe(Effect.provide(layer), Effect.timeout(windows ? "75 seconds" : "25 seconds")),
        );

        expect(finished.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });

        expect(guard().isReady()).toBe(false);
        expect(replacements).toEqual([]);
        expect(model.requests).toHaveLength(mode === "classic" ? 7 : 5);
        expect(model.upgrades()).toBe(0);
        expect(model.keys.every((key) => key === "Bearer fixture")).toBe(true);
        expect(model.requests.every((request) => !request.includes(synthetic))).toBe(true);
        expect(outputs(model.requests.at(-2)).includes("[REDACTED]")).toBe(true);
        expect(outputs(model.requests.at(-1))).toContain("[REDACTED]");
        expect(model.requests.at(-1)).toContain(`Fixture answer ${model.requests.length - 1}`);
        expect(model.requests.at(-1)).toContain("Continue the original conversation.");
        const expectedCwd = mode === "classic" ? nextCwd : cwd;
        const serializedCwd = JSON.stringify(windows ? realpathSync.native(expectedCwd) : expectedCwd).slice(1, -1);
        expect(model.requests.at(-1)).toContain(serializedCwd);
        expect(model.requests[1]).toContain("Before the first project secret grant.");

        if (mode === "classic") {
          expect(outputs(model.requests[2])).toContain("A project secret was redacted from the tool result.");
          expect(outputs(model.requests[2])).toContain("[REDACTED] PUBLIC_COMPLETE");
          expect(outputs(model.requests[3])).toContain("[REDACTED] PUBLIC_START");
          expect(outputs(model.requests[4])).toContain("[REDACTED] PUBLIC_POLL");
          expect(outputs(model.requests[5])).toContain("[REDACTED]Operation not permitted");
        }

        spec.cwd = expectedCwd;

        if (mode === "code") {
          // A worker predating replay receipts left a file marker and the native rollout.
          using db = new Database(join(dir, "journal.db"));
          expect(db.query("DELETE FROM provider_state WHERE key='projectSecretOutputs'").run().changes).toBe(1);
        }

        const cold = CodexThreads.use((threads) =>
          Effect.gen(function* () {
            yield* threads.startTurn(spec, coldId, create(UserInputSchema, { text: "Continue after restart." }));
            const event = yield* Effect.promise(() => coldEnd.promise);

            expect(event.body.value).toMatchObject({ outcome: TurnOutcome.COMPLETED });
            expect(guard().isReady()).toBe(true);
          }),
        );

        await Effect.runPromise(
          cold.pipe(Effect.provide(layer), Effect.timeout(windows ? "45 seconds" : "20 seconds")),
        );
        expect(replacements).toEqual([]);
        expect(model.requests).toHaveLength(mode === "classic" ? 9 : 7);
        const request = model.requests.at(-1)!;

        expect(model.requests.every((body) => !body.includes(synthetic))).toBe(true);
        expect(request).toContain("Before the first project secret grant.");
        expect(request).toContain("Continue the original conversation.");
        expect(request).toContain(`Fixture answer ${model.requests.length - 2}`);
        expect(request.match(/Continue after restart\./g)).toHaveLength(1);
        expect(outputs(request)).toContain("[REDACTED]");
        expect(outputs(request)).toContain("AFTER_RESUME_OUTPUT");

        if (mode === "classic") {
          expect(outputs(request)).toContain("PUBLIC_COMPLETE");
          expect(outputs(request)).toContain("[REDACTED] PUBLIC_START");
          expect(outputs(request)).toContain("[REDACTED] PUBLIC_POLL");
        }
      } finally {
        unbind?.();
        files.close();
        admitted.resolve();
        await model.stop();
        await removeWindowsFixture(dir);
      }
    },
    windows ? 120_000 : 60_000,
  );

function fixtureAuth(home: string, upstream: URL, useChatgpt: boolean, account: string) {
  const encode = (value: JsonObject) => Buffer.from(JSON.stringify(value)).toString("base64url");

  const token = `${encode({ alg: "none" })}.${encode({
    email: "fixture@example.invalid",
    exp: Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": {
      chatgpt_account_id: account,
      chatgpt_user_id: crypto.randomUUID(),
      chatgpt_plan_type: "plus",
    },
  })}.fixture`;

  const apiKey = "sk-synthetic-native-fixture";

  const auth = useChatgpt
    ? {
        auth_mode: "chatgpt",
        OPENAI_API_KEY: null,
        tokens: { id_token: token, access_token: token, refresh_token: "fixture", account_id: account },
        last_refresh: new Date().toISOString(),
      }
    : { auth_mode: "apikey", OPENAI_API_KEY: apiKey };

  writeFileSync(join(home, "auth.json"), JSON.stringify(auth), { mode: 0o600 });
  writeFileSync(
    join(home, "config.toml"),
    [
      'cli_auth_credentials_store = "file"',
      `openai_base_url = ${JSON.stringify(new URL("v1", upstream).href)}`,
      `chatgpt_base_url = ${JSON.stringify(new URL("backend-api", upstream).href)}`,
      "features.plugins = false",
      "features.apps = false",
      "analytics.enabled = false",
    ].join("\n"),
  );

  return `Bearer ${useChatgpt ? token : apiKey}`;
}

for (const auth of ["apikey", "chatgpt"] as const)
  test.skipIf(!codex)(
    `Codex native (${auth}) reads a private project secret file and continues the same session`,
    async () => {
      const dir = temp("canopy-native-project-secret-");
      const cwd = join(dir, "project");
      const home = join(dir, "codex-home");
      mkdirSync(cwd);
      mkdirSync(home);
      const files = new ThreadSecretFiles(join(dir, "worker"));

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
      const nextId = crypto.randomUUID();
      const resumedId = crypto.randomUUID();
      const resumed = Promise.withResolvers<ThreadEvent>();
      const value = `fixture-${crypto.randomUUID()}`;

      const delivery = create(ThreadSecretDeliverySchema, {
        requestId: crypto.randomUUID(),
        threadId: spec.threadId,
        turnId,
        revision: 1,
        value,
        cwd,
        expiresAt: timestampFromDate(new Date(Date.now() + 60_000)),
      });

      const path = join(files.root, spec.threadId, delivery.requestId);
      const account = crypto.randomUUID();
      const started = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<ThreadEvent>();
      const continued = Promise.withResolvers<ThreadEvent>();
      const replacements: string[] = [];
      let mark: (() => boolean) | undefined;

      const cmd = windows
        ? `Write-Output ((${windowsRead(path)}) + ' NATIVE_PUBLIC')`
        : `${unixRead(path)}; printf ' NATIVE_PUBLIC'`;

      const model = mockModel(
        [() => functionCall("exec_command", { cmd })],
        async () => {
          await started.promise;
          files.beginProjectTurn(spec.threadId, turnId);
          expect(files.apply(delivery, mark)).toMatchObject({ applied: true, file: path });
        },
        { grantRequest: 1, ...(auth === "chatgpt" && { accountId: account }) },
      );

      const expectedAuth = fixtureAuth(home, model.url, auth === "chatgpt", account);
      const profile = resolveProfiles([], ["codex"]).find((entry) => entry.resolved?.kind === "native")?.resolved;

      if (!profile) throw new Error("Missing native fixture profile");

      const layer = CodexThreads.layer({
        launch: codexAppServerLaunch(
          [profile],
          fixtureEnv(dir),
          codex ?? undefined,
          undefined,
          home,
          {},
          codexThreadLaunchArgs(),
        ),
        clientVersion: "test",
        profile: () => profile,
        publish(event) {
          if (event.turnId === turnId && event.body.case === "turnStarted") started.resolve();

          if (event.turnId === turnId && event.body.case === "turnFinished") finish.resolve(event);

          if (event.turnId === nextId && event.body.case === "turnFinished") continued.resolve(event);

          if (event.turnId === resumedId && event.body.case === "turnFinished") resumed.resolve(event);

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
            mark = () => Effect.runSync(journal.markProjectSecretTurn(spec.threadId, turnId));
            spec.providerThreadId = yield* threads.create(spec);
            yield* threads.startTurn(spec, turnId, create(UserInputSchema, { text: "Read the native fixture." }));
            expect((yield* Effect.promise(() => finish.promise)).body.value).toMatchObject({
              outcome: TurnOutcome.COMPLETED,
            });
            files.finishProjectTurn(spec.threadId, turnId);
            expect(existsSync(path)).toBe(false);
            yield* threads.startTurn(spec, nextId, create(UserInputSchema, { text: "Continue the native fixture." }));
            expect((yield* Effect.promise(() => continued.promise)).body.value).toMatchObject({
              outcome: TurnOutcome.COMPLETED,
            });
          }).pipe(Effect.provide(layer), Effect.timeout(windows ? "75 seconds" : "45 seconds")),
        );

        // The relay can still protect history when new grants are disabled.
        spec.enableAgentBus = auth === "chatgpt";

        await Effect.runPromise(
          Effect.gen(function* () {
            const threads = yield* CodexThreads;
            yield* threads.startTurn(spec, resumedId, create(UserInputSchema, { text: "Resume the native fixture." }));
            expect((yield* Effect.promise(() => resumed.promise)).body.value).toMatchObject({
              outcome: TurnOutcome.COMPLETED,
            });
            expect(projectSecretGuard(spec.threadId).isReady()).toBe(spec.enableAgentBus);
          }).pipe(Effect.provide(layer), Effect.timeout(windows ? "45 seconds" : "15 seconds")),
        );

        expect(replacements).toEqual([]);
        expect(model.requests).toHaveLength(4);
        expect(model.requests.at(-1)).toContain("Fixture answer 3");
        expect(model.keys.every((key) => key === expectedAuth)).toBe(true);
        expect(model.accounts.every((id) => id === (auth === "chatgpt" ? account : null))).toBe(true);
        expect(model.requests.some((request) => request.includes(value))).toBe(false);
        expect(outputs(model.requests.at(-1))).toContain("[REDACTED] NATIVE_PUBLIC");
        expect(model.requests.at(-1)).toContain("Fixture answer 2");
      } finally {
        started.resolve();
        files.close();
        await model.stop();
        await removeWindowsFixture(dir);
      }
    },
    windows ? 120_000 : 60_000,
  );
