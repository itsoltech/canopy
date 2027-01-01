import { mkdirSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PermissionMode, type CodexVoiceCommand } from "@canopy/contracts";
import { Effect, Queue } from "effect";
import { CodexAppServer } from "../providers/codex/app-server.ts";
import { codexThreadProvider } from "../providers/codex/launch.ts";
import { confirmsVoicePermissions } from "../providers/codex/permissions.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { codexVoiceVersion, type VoiceCall } from "../runtime/voice-call.ts";
import { codexBotAuth, selectedCodexLogin } from "./codex-auth.ts";
import { botCodexLaunch } from "./codex.ts";

const unavailable = () => new Error("Discord voice is unavailable.");

/** One isolated app-server per channel call. No bot turn, workspace, MCP bridge or journal. */
export class DiscordVoice {
  // Snapshots supersede each other, even while the call is connecting.
  readonly #context = Effect.runSync(Queue.sliding<string>(1));

  update(snapshot: string) {
    if (snapshot && snapshot.length <= 4096) Queue.offerUnsafe(this.#context, snapshot);
  }

  async run(ctx: HostContext, command: CodexVoiceCommand, call: VoiceCall) {
    const { discordProfileId, discordModel: model, discordPrompt: prompt } = command;
    const { config, options } = ctx.state;

    const profile = config?.profiles.find(
      ({ resolved }) => resolved?.id === discordProfileId && resolved.providers.includes("codex"),
    )?.resolved;

    const executable = profile?.runtime.executablePath || config?.codex.executable;

    if (!profile || !config?.codex.enabled || !executable || !model.trim() || !prompt.trim()) throw unavailable();
    const linkLogin = profile.kind === "native" && (profile.runtime.ownLogin || config.codex.linkDeviceLogin);

    if (profile.kind === "native" && !linkLogin) throw unavailable();

    const { signal } = call;
    signal.throwIfAborted();
    const home = mkdtempSync(join(tmpdir(), "canopy-voice-"));
    const cwd = join(home, "work");

    try {
      mkdirSync(cwd, { mode: 0o700 });
      const session = { home, cwd, linkLogin, codexSqliteHome: home, transient: true as const };

      const auth = codexBotAuth({
        session,
        profile,
        signal,
        ...(linkLogin && { codexLogin: selectedCodexLogin(ctx, profile, config, signal) }),
      });

      const launch = await botCodexLaunch(
        {
          session,
          profile,
          executable,
          input: { model, effort: "", webAccess: false },
        },
        signal,
      );

      const connect = Effect.gen(function* () {
        const server = yield* CodexAppServer.open({
          launch,
          cwd,
          clientVersion: options.clientVersion,
          onServerRequest: auth.onServerRequest,
        });

        const version = codexVoiceVersion(server);

        if (!version || !Bun.semver.satisfies(version, ">=0.177.4")) return yield* Effect.fail(unavailable());
        yield* auth.login(server);
        const { modelProvider } = codexThreadProvider(profile);

        const started = yield* server.request("thread/start", {
          model,
          modelProvider,
          allowProviderModelFallback: false,
          cwd,
          ephemeral: true,
          approvalPolicy: "never",
          sandbox: "read-only",
          dynamicTools: [],
          environments: [],
          baseInstructions: prompt,
          developerInstructions: "",
          config: { project_doc_max_bytes: 0, mcp_servers: {}, developer_instructions: "", web_search: "disabled" },
        });

        if (
          !started.thread.id ||
          !started.thread.ephemeral ||
          started.thread.path ||
          started.model !== model ||
          started.modelProvider !== modelProvider ||
          !confirmsVoicePermissions(PermissionMode.READ_ONLY, started)
        )
          return yield* Effect.fail(unavailable());

        return { server, threadId: started.thread.id };
      });

      await Effect.runPromise(
        connect.pipe(
          Effect.timeout("30 seconds"),
          Effect.flatMap(({ server, threadId }) =>
            call.run(server, threadId, { prompt, discordContext: this.#context }),
          ),
          Effect.scoped,
        ),
        { signal },
      );
    } finally {
      Queue.shutdownUnsafe(this.#context);
      await rm(home, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
