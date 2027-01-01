import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ThreadSpecSchema } from "@canopy/contracts";
import type { JsonValue } from "@canopy/domain";
import { Effect, ManagedRuntime, Schema } from "effect";
import { Journal } from "../../journal/index.ts";
import { projectSecretGuard } from "../../runtime/project-secret-guard.ts";
import { resolveProfiles } from "../profiles.ts";
import { CodexAppServerError, type CodexMethods } from "./app-server.ts";
import { codexAppServerLaunch } from "./launch.ts";
import { codexProjectSecretProtection } from "./project-secret-protection.ts";

const profiles = resolveProfiles(
  [{ id: "fixture", kind: "cliproxyapi", baseUrl: "https://model.invalid", apiKey: "synthetic-marker" }],
  ["codex"],
);

const userAgent = "codex/999.0.0-preview (fixture)";

function launch(kind: "native" | "cliproxyapi") {
  const profile = profiles.find((entry) => entry.resolved?.kind === kind)?.resolved;

  if (!profile) throw new Error(`Missing ${kind} test profile`);

  return codexAppServerLaunch([profile], { PATH: process.env["PATH"] });
}

for (const kind of ["native", "cliproxyapi"] as const)
  test(`Codex sets up project secret protection for ${kind}`, async () => {
    const protection = codexProjectSecretProtection(launch(kind), userAgent);

    try {
      expect(protection).toBeDefined();
    } finally {
      await protection?.close();
    }
  });

function nativeFixture(baseUrl: string) {
  const profile = profiles.find((entry) => entry.resolved?.kind === "native")?.resolved;
  const protection = codexProjectSecretProtection(launch("native"), userAgent);

  if (!profile || !protection) throw new Error("Missing native protection");
  const accountRead = Promise.withResolvers<void>();
  const accountReply = Promise.withResolvers<void>();

  const replies: Partial<Record<keyof CodexMethods, JsonValue>> = {
    "config/read": { config: { model_provider: "openai", openai_base_url: baseUrl } },
    "configRequirements/read": { requirements: null },
    getAuthStatus: { requiresOpenaiAuth: true, authMethod: "apikey", authToken: null },
    "account/read": { requiresOpenaiAuth: true, account: { type: "apiKey" }, workspaceRouting: null },
  };

  const ctx = {
    options: { profile: () => profile },
    codex: {
      request<M extends keyof CodexMethods>(method: M) {
        const reply = replies[method];

        if (reply === undefined)
          return Effect.fail(new CodexAppServerError({ method, message: "Unexpected RPC in test" }));

        // SAFETY: the fixture supplies the corresponding wire result keyed by RPC method.
        const result = reply as CodexMethods[M]["result"];

        if (method !== "account/read") return Effect.succeed(result);
        accountRead.resolve();

        return Effect.promise(() => accountReply.promise).pipe(Effect.as(result));
      },
    },
  };

  const spec = create(ThreadSpecSchema, {
    threadId: crypto.randomUUID(),
    cwd: process.cwd(),
    enableAgentBus: true,
    projectSecretsConfigured: true,
  });

  const signal = new AbortController().signal;

  return { ctx, spec, signal, protection, accountRead, accountReply };
}

test("Codex refuses the route when the account changes during discovery", async () => {
  const { ctx, spec, signal, protection, accountRead, accountReply } = nativeFixture("http://127.0.0.1:8001/v1");
  const stale = protection.config(ctx, spec, signal);

  try {
    expect(await Promise.race([accountRead.promise.then(() => true), stale.then(() => false)])).toBe(true);
    protection.accountChanged();
    accountReply.resolve();
    expect(await stale).toBeUndefined();
    expect(await protection.config(ctx, spec, signal)).toHaveProperty("openai_base_url");
  } finally {
    accountReply.resolve();
    await stale;
    await protection.close();
  }
}, 15_000);

test("an unfamiliar CLI must prove both the session hook and the turn's own filtered route", async () => {
  let received = 0;

  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      received++;

      return new Response(null, { status: 204 });
    },
  });

  const { ctx, spec, signal, protection, accountReply } = nativeFixture(new URL("v1", model.url).href);
  const runtime = ManagedRuntime.make(Journal.layer(":memory:"));
  const nativeId = crypto.randomUUID();
  const ready = () => projectSecretGuard(spec.threadId).isReady();

  try {
    accountReply.resolve();

    const config = Schema.decodeUnknownSync(
      Schema.Struct({
        openai_base_url: Schema.String,
        "hooks.SessionStart": Schema.Array(
          Schema.Struct({ hooks: Schema.Array(Schema.Struct({ command: Schema.String })) }),
        ),
      }),
    )(await protection.config(ctx, spec, signal));

    protection.bind(spec.threadId, nativeId, await runtime.runPromise(Journal));
    const shell = protection.shellHooks(spec.threadId, nativeId);

    const sessionStart = {
      source: "sessionFlags",
      sourcePath: resolve("/<session-flags>/config.toml"),
      handlerType: "command",
      executionMode: "sync",
      eventName: "sessionStart",
      scope: "thread",
    } as const;

    expect(shell?.matches(sessionStart)).toBe(true);
    expect(shell?.matches({ ...sessionStart, source: "project" })).toBe(false);
    expect(shell?.matches({ ...sessionStart, sourcePath: resolve("config.toml") })).toBe(false);
    expect(shell?.matches({ ...sessionStart, eventName: "preToolUse", scope: "turn" })).toBe(false);

    const send = async (id: string, input: JsonValue, turn = "first") =>
      (
        await fetch(config.openai_base_url + "/responses", {
          method: "POST",
          headers: {
            "thread-id": id,
            "x-codex-turn-metadata": JSON.stringify({ turn_id: turn }),
            authorization: "Bearer fixture",
          },
          body: JSON.stringify({ model: "fixture", input }),
        })
      ).status;

    const input = [{ type: "message", role: "user", content: "Check" }];
    protection.beginTurn(spec.threadId, nativeId, "first");
    expect(await send(nativeId, input)).toBe(204);
    expect(ready()).toBe(false);

    // Invoke the synchronous hook generated by Canopy, as the CLI would.
    const command = config["hooks.SessionStart"][0]!.hooks[0]!.command;

    const hook = Bun.spawn(
      process.platform === "win32" ? ["powershell.exe", "-NoProfile", "-Command", command] : ["sh", "-c", command],
      {
        stdin: new Blob([JSON.stringify({ hook_event_name: "SessionStart", session_id: nativeId })]),
        stdout: "ignore",
      },
    );

    expect(await hook.exited).toBe(0);
    expect(ready()).toBe(false);
    expect(shell?.current()).toBe(false);
    expect(await send(nativeId, input)).toBe(204);
    expect(ready()).toBe(true);
    expect(shell?.current()).toBe(true);
    expect(protection.shellHooks(spec.threadId, crypto.randomUUID())?.current()).toBe(false);

    protection.beginTurn(spec.threadId, nativeId, "second");
    expect(ready()).toBe(false);
    expect(shell?.current()).toBe(false);
    expect(await send(nativeId, input, "first")).toBe(204);
    expect(ready()).toBe(false);
    expect(await send(crypto.randomUUID(), input, "second")).toBe(409);
    expect(ready()).toBe(false);
    expect(await send(nativeId, { opaque: true }, "second")).toBe(409);
    expect(ready()).toBe(false);
    expect(await send(nativeId, input, "third")).toBe(204);
    expect(ready()).toBe(false);
    protection.beginTurn(spec.threadId, nativeId, "third");
    expect(ready()).toBe(true);
    expect(received).toBe(4);
    protection.release(spec.threadId);
    expect(shell?.current()).toBe(false);
  } finally {
    await protection.close();
    await runtime.dispose();
    await model.stop(true);
  }
}, 15_000);
