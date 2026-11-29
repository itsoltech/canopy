import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { JsonObject } from "@canopy/domain";

const ModelRequest = z.object({
  model: z.string(),
  stream: z.boolean().optional(),
  messages: z.array(z.object({ role: z.string(), content: z.unknown().optional() })),
  tools: z.array(z.object({ function: z.object({ name: z.string() }) })).optional(),
});

export function localModel() {
  let next: { tool: string; input: JsonObject } | undefined;
  let hold = false;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const messages: string[] = [];
  const selections = new Set<string>();
  const tools = new Set<string>();

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions")
        return new Response(null, { status: 404 });
      const body = ModelRequest.parse(await request.json());
      let operation: typeof next;

      if (body.tools?.length) {
        selections.add(`${body.model}/${request.headers.get("x-fixture-effort") ?? ""}`);
        const names = body.tools.map((row) => row.function.name);

        for (const name of names) tools.add(name);
        messages.push(JSON.stringify(body.messages));

        if (next && names.includes(next.tool)) {
          operation = next;
          next = undefined;
        }

        if (hold) {
          entered.resolve();
          await release.promise;
        }
      }

      const reply = "Local ACP verification reply";

      if (!body.stream)
        return Response.json({ choices: [{ message: { role: "assistant", content: reply }, finish_reason: "stop" }] });
      const id = crypto.randomUUID();

      const delta = operation
        ? {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                type: "function",
                id,
                function: { name: operation.tool, arguments: JSON.stringify(operation.input) },
              },
            ],
          }
        : { role: "assistant", content: reply };

      const chunks = [
        { choices: [{ index: 0, delta, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: operation ? "tool_calls" : "stop" }] },
        { choices: [], usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 } },
      ];

      return new Response(
        chunks
          .map(
            (chunk) =>
              `data: ${JSON.stringify({ ...chunk, id, object: "chat.completion.chunk", created: 1, model: "fixture" })}\n\n`,
          )
          .join("") + "data: [DONE]\n\n",
        {
          headers: { "content-type": "text/event-stream" },
        },
      );
    },
  });

  return {
    url: new URL("/v1", server.url).href,
    messages,
    selections,
    tools,
    call(tool: string, input: JsonObject) {
      next = { tool, input };
    },
    hold() {
      hold = true;

      return entered.promise;
    },
    async close() {
      release.resolve();
      await server.stop(true);
    },
  };
}

function configureFx(home: string, url: string) {
  const dir = join(home, ".fx");
  mkdirSync(dir);
  const limits = { context_window: 65536, max_output_tokens: 8192, supports_tool_use: true };
  writeFileSync(
    join(dir, "settings.json"),
    JSON.stringify({
      provider: "local",
      permission_mode: "full-access",
      auto_upgrade: false,
      providers: {
        local: {
          protocol: "openai-chat-completions",
          base_url: url,
          auth: { type: "none" },
          model_metadata: { first: limits, second: limits },
        },
      },
      models: { local: "first" },
    }),
  );
}

export function cliFixture(root: string, cli: "opencode" | "copilot" | "vibe" | "qwen" | "fx", url: string) {
  const home = realpathSync(root);
  const cwd = join(home, "workspace");
  mkdirSync(cwd);

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_STATE_HOME: join(home, "state"),
    XDG_CACHE_HOME: join(home, "cache"),
    XDG_DATA_HOME: join(home, "data"),
    XDG_RUNTIME_DIR: join(home, "run"),
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent",
    HTTP_PROXY: "http://127.0.0.1:1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    NO_PROXY: "localhost,127.0.0.1",
    TMPDIR: home,
    TEMP: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
  };

  if (cli === "fx") {
    configureFx(home, url);

    return { cwd, args: ["acp"], env: { ...env, FX_AUTO_UPGRADE: "0", FX_SOUND: "0" } };
  }

  if (cli === "vibe") {
    const dir = join(home, ".vibe");
    mkdirSync(dir);
    writeFileSync(
      join(dir, "config.toml"),
      [
        'active_model = "local"',
        "enable_telemetry = false",
        "[[providers]]",
        'name = "loopback"',
        `api_base = "${url}"`,
        "[[models]]",
        'name = "local"',
        'alias = "local"',
        'provider = "loopback"',
        "[[models]]",
        'name = "alternate"',
        'alias = "alternate"',
        'provider = "loopback"',
      ].join("\n"),
    );

    const args: string[] = [];

    return { cwd, env, args };
  }

  if (cli === "qwen") {
    const dir = join(home, ".qwen");
    mkdirSync(dir);
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        $version: 4,
        security: { auth: { selectedType: "openai" } },
        model: { name: "local" },
        modelProviders: { openai: [{ id: "local", baseUrl: url, envKey: "LOCAL_MODEL_LABEL" }] },
      }),
    );

    // Qwen requires a nonempty string even when the loopback model server needs no credentials.
    return { cwd, args: ["--acp"], env: { ...env, LOCAL_MODEL_LABEL: "not-needed" } };
  }

  if (cli === "copilot")
    return {
      cwd,
      args: ["--acp", "--stdio"],
      env: {
        ...env,
        COPILOT_OFFLINE: "true",
        COPILOT_DISABLE_LOGIN_SHELL_ENV: "true",
        COPILOT_HOME: join(home, "copilot"),
        COPILOT_CACHE_HOME: join(home, "cache"),
        COPILOT_PROVIDER_TYPE: "openai",
        COPILOT_PROVIDER_BASE_URL: url,
        COPILOT_MODEL: "gpt-4.1",
        COPILOT_PROVIDER_WIRE_API: "completions",
        COPILOT_ALLOW_ALL: "true",
      },
    };
  const models = join(home, "models.json");
  writeFileSync(models, "{}");
  // Exercise both instance-supplied and project permissions that normally auto-allow this write.
  const rule = { action: "edit", resource: "*", effect: "allow" };
  writeFileSync(join(cwd, "opencode.json"), JSON.stringify({ agents: { build: { permissions: [rule] } } }));

  const info = {
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    cost: { input: 0, output: 0 },
    limit: { context: 100000, output: 10000 },
  };

  const config = {
    update: "disable",
    model: "fixture/first",
    agents: { build: { permissions: [rule] } },
    providers: {
      fixture: {
        name: "Fixture",
        package: "aisdk:@ai-sdk/openai-compatible",
        settings: { baseURL: url },
        models: {
          first: { ...info, name: "First", variants: [{ id: "low" }, { id: "high" }] },
          second: { ...info, name: "Second", variants: [{ id: "max", headers: { "x-fixture-effort": "max" } }] },
        },
      },
    },
  };

  return {
    cwd,
    args: ["acp"],
    env: {
      ...env,
      OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      OPENCODE_MODELS_PATH: models,
      OPENCODE_DISABLE_MODELS_FETCH: "true",
      OPENCODE_FLAGS: "-full_codemode",
      OPENCODE_DISABLE_AUTOUPDATE: "true",
    },
  };
}
