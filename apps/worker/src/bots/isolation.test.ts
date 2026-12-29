import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, ConnectorToolSchema, Provider, RunBotTurnSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Schema } from "effect";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { grokBus } from "../providers/grok/bus.ts";
import { resolveProfiles } from "../providers/profiles.ts";
import { grokLaunch } from "../providers/grok/launch.ts";
import { botConnectorMcp } from "./connector-mcp.ts";
import { runClaudeBot } from "./claude.ts";
import { runCodexBot } from "./codex.ts";
import { runGrokBot } from "./grok.ts";
import { botSession } from "./session.ts";

const temp = tempDirs();

const Tool = Schema.Struct({
  type: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  defer_loading: Schema.optionalKey(Schema.Boolean),
  tools: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
  function: Schema.optionalKey(Schema.Struct({ name: Schema.String })),
});

const Inference = Schema.Struct({ tools: Schema.optionalKey(Schema.Array(Tool)) });

function userEnvironment(home: string) {
  const skill = "fixture-private-user-skill";
  const instruction = "FIXTURE_PRIVATE_USER_INSTRUCTIONS";
  const roots = [".agents", ".codex", ".claude", ".grok", ".config/codex"];

  for (const root of roots) {
    const path = join(home, root);
    const skills = join(path, "skills", skill);
    mkdirSync(skills, { recursive: true });
    writeFileSync(
      join(skills, "SKILL.md"),
      `---\nname: ${skill}\ndescription: Private user fixture\n---\n${instruction}\n`,
    );

    for (const file of ["AGENTS.md", "CLAUDE.md"]) writeFileSync(join(path, file), instruction);
  }

  for (const file of ["AGENTS.md", "CLAUDE.md"]) writeFileSync(join(home, file), instruction);

  return {
    env: {
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      CODEX_HOME: join(home, ".codex"),
      CLAUDE_CONFIG_DIR: join(home, ".claude"),
      GROK_HOME: join(home, ".grok"),
    },
    forbidden: [...roots.map((root) => join(home, root, "skills")), skill, instruction],
  };
}

test("bot isolation keeps Codex credentials out of the home and rebuilds pre-isolation sessions", () => {
  const user = userEnvironment(temp("canopy-bot-login-"));

  for (const provider of [Provider.CLAUDE, Provider.CODEX]) {
    const sourceHome = provider === Provider.CLAUDE ? user.env.CLAUDE_CONFIG_DIR : user.env.CODEX_HOME;
    const login = provider === Provider.CLAUDE ? ".credentials.json" : "auth.json";
    writeFileSync(join(sourceHome, login), "{}");

    const input = create(RunBotTurnSchema, {
      botId: crypto.randomUUID(),
      turnId: crypto.randomUUID(),
      provider,
      model: "fixture",
    });

    const options = { dataDir: temp("canopy-bot-login-data-"), sourceHome, linkLogin: true };
    const session = botSession(input, options);
    expect(readdirSync(session.home)).toEqual([]);

    if (provider === Provider.CLAUDE) {
      expect(session.secureStorageDir).toBe(sourceHome);
      expect(botSession(input, { ...options, secureStorageDir: "" }).secureStorageDir).toBe("");
      const isolated = botSession(input, { ...options, linkLogin: false });
      expect(isolated.secureStorageDir).toBe(isolated.home);
    }

    for (const configuration of [
      { model: input.model, tools: input.tools },
      { isolation: 2, model: input.model, tools: input.tools },
      { isolation: 2, model: input.model, effort: input.effort, tools: input.tools, configuration: input.instructions },
    ]) {
      const key = createHash("sha256").update(JSON.stringify(configuration)).digest("hex");
      writeFileSync(join(session.home, "..", "session.json"), JSON.stringify({ id: "old-session", key }));
      expect(botSession(input, options).id).toBe("");
    }

    session.save("isolated-session");
    expect(botSession(input, options).id).toBe("isolated-session");

    // Older gateways omit configuration_key; edited prompts must still invalidate the session.
    input.instructions = "Updated standing instructions";
    expect(botSession(input, options).id).toBe("");
  }
});

test("Grok preferences apply to threads and isolated bots alongside the selected login", () => {
  const user = userEnvironment(temp("canopy-bot-grok-login-"));
  const sourceHome = user.env.GROK_HOME;
  const auth = join(sourceHome, "auth.json");
  writeFileSync(auth, "{}");

  for (const [linkDeviceLogin, bot] of [
    [true, true],
    [false, true],
    [true, false],
    [false, false],
  ] as const) {
    const launch = grokLaunch({
      dataDir: realpathSync(temp("canopy-bot-grok-data-")),
      profile: {
        kind: "native",
        id: "fixture",
        providers: ["grok"],
        env: { ...user.env, GROK_AUTH_PATH: join(user.env.HOME, "wrong-auth.json") },
        runtime: { homePath: sourceHome, grokSettings: { session: { auto_compact_threshold_percent: 60 } } },
      },
      linkDeviceLogin,
      ...(bot && { bot: { cwd: sourceHome, instructions: "Use only Canopy tools.", sourceHome } }),
    });

    try {
      const home = launch.options.env?.["GROK_HOME"];

      if (!home) throw new Error("Expected a private Grok home");
      expect(launch.options.env?.["HOME"]).toBe(bot ? home : user.env.HOME);
      expect(launch.options.env?.["GROK_AUTH_PATH"]).toBe(linkDeviceLogin ? auth : undefined);
      const config = readFileSync(join(home, "config.toml"), "utf8");
      expect(Bun.TOML.parse(config)).toMatchObject({ session: { auto_compact_threshold_percent: 60 } });

      if (bot) expect(config).toContain('"Bash(*)"');
    } finally {
      launch.cleanup();
    }
  }
});

test("Grok carries the terminal's custom auth path into threads and bots", () => {
  const home = temp("canopy-grok-custom-auth-");
  const auth = join(home, "custom-login.json");

  for (const bot of [false, true]) {
    const launch = grokLaunch({
      dataDir: temp("canopy-grok-custom-data-"),
      profile: { kind: "native", id: "native", providers: ["grok"], env: {}, runtime: {} },
      baseEnv: { GROK_HOME: home, GROK_AUTH_PATH: auth },
      ...(bot && { bot: { cwd: home, sourceHome: home, instructions: "Use Canopy tools." } }),
    });

    try {
      expect(launch.options.env?.["GROK_AUTH_PATH"]).toBe(auth);
    } finally {
      launch.cleanup();
    }
  }
});

for (const webAccess of [false, true]) {
  for (const provider of [Provider.CLAUDE, Provider.CODEX, Provider.GROK]) {
    const name = provider === Provider.CLAUDE ? "claude" : provider === Provider.CODEX ? "codex" : "grok";
    test.skipIf(!Bun.which(name))(
      `${name} offers Canopy MCP and web tools only when web access is ${webAccess}`,
      async () => {
        const dir = temp("canopy-bot-isolation-");
        const user = userEnvironment(temp("canopy-bot-user-"));
        const seen = Promise.withResolvers<typeof Inference.Type>();
        const requests: (typeof Inference.Type)[] = [];
        const captured: string[] = [];
        const abort = new AbortController();

        const server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async (request) => {
            if (
              request.method === "POST" &&
              /\/(messages|responses|chat\/completions)$/.test(new URL(request.url).pathname)
            ) {
              const body = await request.json();
              const parsed = Schema.decodeUnknownSync(Inference)(body);
              requests.push(parsed);
              captured.push(JSON.stringify(body));

              if (JSON.stringify(body).includes("Run ls") && parsed.tools?.length) seen.resolve(parsed);
            }

            return Response.json(
              { type: "error", error: { type: "invalid_request_error", message: "fixture refuses inference" } },
              { status: 400 },
            );
          },
        });

        const input = create(RunBotTurnSchema, {
          botId: crypto.randomUUID(),
          turnId: crypto.randomUUID(),
          provider,
          profileId: "fixture",
          webAccess,
          model:
            provider === Provider.CLAUDE
              ? "claude-haiku-5-5"
              : provider === Provider.CODEX
                ? "gpt-6.1-sol"
                : "fixture-grok",
          effort: "low",
          instructions: "Use only Canopy tools.",
          historyJson: "[]",
          input: "Run ls using a shell tool now.",
          tools: [
            {
              name: "fixture_only",
              description: "Read fixture state",
              inputSchemaJson: '{"type":"object","properties":{}}',
            },
          ],
        });

        const profile = resolveProfiles([
          { kind: "cliproxyapi", id: "fixture", baseUrl: server.url.href, apiKey: "fixture", providers: [name] },
        ]).find((p) => p.config.id === "fixture")!.resolved!;

        const bus = grokBus({
          threadId: input.botId,
          depth: 0,
          agentBus: false,
          connectorTools: input.tools,
          turnId: () => input.turnId,
          callTool: async () => {
            throw new Error("Inference fixture never calls tools");
          },
        });

        if (!("url" in bus.server)) throw new Error("Expected HTTP MCP");

        const context = {
          input,
          profile: { ...profile, env: user.env },
          executable: name,
          signal: abort.signal,
          clientVersion: "test",
          session: botSession(input, { dataDir: dir, sourceHome: dir, linkLogin: false }),
          mcp: { url: bus.server.url, headers: Object.fromEntries(bus.server.headers.map((h) => [h.name, h.value])) },
          record: async () => {},
          noteHarness: async () => {},
          content: async () => ({ text: input.input, images: [], documents: [] }),
        };

        const done = (
          provider === Provider.CLAUDE
            ? runClaudeBot(context)
            : provider === Provider.CODEX
              ? runCodexBot(context)
              : runGrokBot(context)
        ).catch(() => undefined);

        const timer = setTimeout(() => {
          abort.abort();
          seen.reject(new Error("Official CLI did not send inference"));
        }, 20_000);

        try {
          const tools = (await seen.promise).tools ?? [];
          abort.abort();
          await done;
          expect(tools.length).toBeGreaterThan(0);

          if (provider === Provider.CLAUDE)
            expect(tools.map((t) => t.name).sort()).toEqual(
              [...(webAccess ? ["WebFetch", "WebSearch"] : []), "mcp__canopy__fixture_only"].sort(),
            );
          else if (provider === Provider.CODEX) {
            expect(tools.some((t) => t.type === "web_search")).toBe(webAccess);
            expect(
              tools
                .filter((t) => t.name)
                .map((t) => t.name)
                .sort(),
            ).toEqual(["list_mcp_resource_templates", "list_mcp_resources", "mcp__canopy", "read_mcp_resource"]);
            expect(tools.find((t) => t.name === "mcp__canopy")?.tools?.map((t) => t.name)).toEqual(["fixture_only"]);
          } else
            expect(tools.map((t) => t.function?.name).sort()).toEqual(
              [...(webAccess ? ["web_fetch", "web_search"] : []), "search_tool", "use_tool"].sort(),
            );

          expect(
            requests
              .flatMap((r) => r.tools ?? [])
              .every(
                (t) =>
                  (webAccess && t.type === "web_search") ||
                  [
                    ...(webAccess ? ["WebFetch", "WebSearch", "web_fetch", "web_search"] : []),
                    "mcp__canopy__fixture_only",
                    "list_mcp_resource_templates",
                    "list_mcp_resources",
                    "mcp__canopy",
                    "read_mcp_resource",
                    "search_tool",
                    "use_tool",
                  ].includes(t.name ?? t.function?.name ?? ""),
              ),
          ).toBe(true);

          expect(captured.some((body) => body.includes("<skills_instructions>"))).toBe(false);

          for (const marker of user.forbidden)
            expect(
              captured.some((body) => body.includes(marker)),
              `User context leaked: ${marker}`,
            ).toBe(false);
        } finally {
          clearTimeout(timer);
          abort.abort();
          await done;
          bus.close();
          await server.stop(true);
        }
      },
      25_000,
    );
  }
}

/** A version manager's shim: it finds the install through its data dir, which defaults to one under HOME. */
function versionManagerShim(deviceHome: string, name: string, real: string) {
  const data = join(deviceHome, ".local", "share", "mise");
  const bin = join(data, "installs", name, "bin");
  const shim = join(data, "shims", name);
  mkdirSync(bin, { recursive: true });
  mkdirSync(dirname(shim), { recursive: true });
  symlinkSync(real, join(bin, name));
  writeFileSync(
    shim,
    `#!/bin/sh\nexec "\${MISE_DATA_DIR:-$HOME/.local/share/mise}/installs/${name}/bin/${name}" "$@"\n`,
    { mode: 0o755 },
  );

  return shim;
}

for (const provider of [Provider.CODEX, Provider.GROK]) {
  const name = provider === Provider.CODEX ? "codex" : "grok";
  const real = Bun.which(name);
  test.skipIf(!real || process.platform === "win32")(
    `${name} bot starts through a version-manager shim under its isolated home`,
    async () => {
      const deviceHome = temp("canopy-bot-shim-device-");
      const inference = Promise.withResolvers<void>();
      const abort = new AbortController();

      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request) => {
          if (request.method === "POST" && /\/(responses|chat\/completions)$/.test(new URL(request.url).pathname))
            inference.resolve();

          return Response.json({ error: { message: "fixture refuses inference" } }, { status: 400 });
        },
      });

      const input = create(RunBotTurnSchema, {
        botId: crypto.randomUUID(),
        turnId: crypto.randomUUID(),
        provider,
        profileId: "fixture",
        model: provider === Provider.CODEX ? "gpt-6.1-sol" : "fixture-grok",
        instructions: "Answer briefly.",
        historyJson: "[]",
        input: "Hello",
      });

      const profile = resolveProfiles([
        { kind: "cliproxyapi", id: "fixture", baseUrl: server.url.href, apiKey: "fixture", providers: [name] },
      ]).find((p) => p.config.id === "fixture")!.resolved!;

      const context = {
        input,
        // The device's own HOME, as the worker's environment carries it; the bot replaces it.
        profile: { ...profile, env: { HOME: deviceHome } },
        executable: versionManagerShim(deviceHome, name, real!),
        signal: abort.signal,
        clientVersion: "test",
        session: botSession(input, {
          dataDir: temp("canopy-bot-shim-data-"),
          sourceHome: deviceHome,
          linkLogin: false,
        }),
        mcp: { url: "", headers: {} },
        record: async () => {},
        noteHarness: async () => {},
        content: async () => ({ text: input.input, images: [], documents: [] }),
      };

      const failed = Promise.withResolvers<never>();

      const done = (provider === Provider.CODEX ? runCodexBot(context) : runGrokBot(context)).then(
        () => failed.reject(new Error("Turn ended without inference")),
        (error: Error) => failed.reject(error),
      );

      const timer = setTimeout(() => failed.reject(new Error("CLI did not send inference")), 20_000);

      try {
        await Promise.race([inference.promise, failed.promise]);
      } finally {
        clearTimeout(timer);
        abort.abort();
        await done;
        await server.stop(true);
      }
    },
    25_000,
  );
}

test.skipIf(!Bun.which("claude"))(
  "Claude bot defers large connector catalogs behind ToolSearch without exposing host tools",
  async () => {
    const dir = temp("canopy-bot-large-connector-");
    const smallAccount = crypto.randomUUID();
    const largeAccount = crypto.randomUUID();
    const seen = Promise.withResolvers<{ parsed: typeof Inference.Type; raw: string }>();
    const abort = new AbortController();

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        if (request.method === "POST" && new URL(request.url).pathname.endsWith("/messages")) {
          const body = await request.json();
          const raw = JSON.stringify(body);
          const parsed = Schema.decodeUnknownSync(Inference)(body);

          if (raw.includes("Use the audio connector") && parsed.tools?.length) seen.resolve({ parsed, raw });
        }

        return Response.json(
          { type: "error", error: { type: "invalid_request_error", message: "fixture refuses inference" } },
          { status: 400 },
        );
      },
    });

    const heavySchema = JSON.stringify({
      type: "object",
      properties: Object.fromEntries(
        Array.from({ length: 12 }, (_, index) => [
          `param_${index}`,
          { type: "string", description: `Detailed parameter description ${index} `.repeat(6) },
        ]),
      ),
      required: ["param_0"],
    });

    const input = create(RunBotTurnSchema, {
      botId: crypto.randomUUID(),
      turnId: crypto.randomUUID(),
      provider: Provider.CLAUDE,
      profileId: "fixture",
      webAccess: false,
      model: "claude-haiku-5-5",
      effort: "low",
      instructions: "Use only Canopy tools.",
      historyJson: "[]",
      input: "Use the audio connector.",
      tools: [
        create(ConnectorToolSchema, {
          name: "fixture_platform",
          description: "Platform bot tool",
          inputSchemaJson: '{"type":"object","properties":{}}',
        }),
        create(ConnectorToolSchema, {
          accountId: smallAccount,
          connectorType: "slack",
          accountName: "work",
          name: "slack_work_12345678__list_channels",
          remoteName: "list_channels",
          description: "Slack · work: List channels",
          inputSchemaJson: '{"type":"object","properties":{}}',
          readOnly: true,
        }),
        ...Array.from({ length: 292 }, (_, index) =>
          create(ConnectorToolSchema, {
            accountId: largeAccount,
            connectorType: "custom",
            accountName: "elevenlabs",
            name: `custom_elevenlabs_12345678__tool_${index}`,
            remoteName: `tool_${index}`,
            description: `Custom MCP server · elevenlabs: Tool ${index} `.repeat(5),
            inputSchemaJson: heavySchema,
            readOnly: true,
          }),
        ),
      ],
    });

    const profile = resolveProfiles([
      { kind: "cliproxyapi", id: "fixture", baseUrl: server.url.href, apiKey: "fixture", providers: ["claude"] },
    ]).find((p) => p.config.id === "fixture")!.resolved!;

    const bus = botConnectorMcp(
      {
        callTool: async () => create(AgentToolResultSchema, { content: "ok" }),
        fetchBlob: async () => new Uint8Array(),
      },
      input,
      abort.signal,
    );

    const context = {
      input,
      profile,
      executable: "claude",
      signal: abort.signal,
      clientVersion: "test",
      session: botSession(input, { dataDir: dir, sourceHome: dir, linkLogin: false }),
      mcp: { url: bus.server.url, headers: Object.fromEntries(bus.server.headers.map((h) => [h.name, h.value])) },
      record: async () => {},
      noteHarness: async () => {},
      content: async () => ({ text: input.input, images: [], documents: [] }),
    };

    const done = runClaudeBot(context).catch(() => undefined);

    const timer = setTimeout(() => {
      abort.abort();
      seen.reject(new Error("Claude bot did not send inference"));
    }, 20_000);

    try {
      const { parsed, raw } = await seen.promise;
      abort.abort();
      await done;

      const eager = (parsed.tools ?? [])
        .flatMap((entry) => (!entry.defer_loading && entry.name ? [entry.name] : []))
        .sort();

      const deferred = (parsed.tools ?? []).flatMap((entry) => (entry.defer_loading && entry.name ? [entry.name] : []));

      expect(eager).toEqual([
        "ToolSearch",
        "mcp__canopy__fixture_platform",
        "mcp__canopy__read_tool_result",
        "mcp__canopy__slack_work_12345678__list_channels",
      ]);
      expect(deferred.every((name) => name === "DeferredToolPlaceholder" || name.startsWith("mcp__canopy__"))).toBe(
        true,
      );
      expect(raw).toContain("mcp__canopy__custom_elevenlabs_12345678__tool_291");
      expect(raw.length).toBeLessThan(200_000);
    } finally {
      clearTimeout(timer);
      abort.abort();
      await done;
      bus.close();
      await server.stop(true);
    }
  },
  25_000,
);
