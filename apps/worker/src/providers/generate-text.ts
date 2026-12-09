import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { query, type Options, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeProviderSettings } from "@canopy/domain/provider-settings";
import { claudeExecutable } from "./claude/executable.ts";
import { spawnClaude } from "./claude/spawn.ts";
import { Cause, Deferred, Effect, Exit, Option, Predicate, Schema, Scope, Stream } from "effect";
import { CodexAppServer } from "./codex/app-server.ts";
import { codexThreadProvider, type CodexAppServerLaunch } from "./codex/launch.ts";
import { prepareCodexHome } from "./codex/home.ts";
import { isClaudeEffort } from "./models.ts";
import type { ResolvedProfile } from "./profiles.ts";
import type { ProviderUsageSnapshot } from "@canopy/contracts";
import { ClaudeConsumedUsage } from "./claude/consumed-usage.ts";
import { CodexConsumedUsage } from "./codex/consumed-usage.ts";
import type { ConsumedUsage } from "./token-usage.ts";
import { ClaudeUsage } from "./claude/usage.ts";
import { codexUsage } from "./usage-limits.ts";
import type { OpenAiPricingCatalog } from "./pricing/model-catalog.ts";
import type { NormalizedImage } from "../images/normalize.ts";
import { userMessage } from "./claude/session-io.ts";

export interface TextInput {
  readonly onConsumedUsage?: ((usage: ConsumedUsage) => void) | undefined;
  readonly onUsage?: ((snapshot: ProviderUsageSnapshot) => void) | undefined;
  readonly usageSnapshot?: ProviderUsageSnapshot | undefined;
  readonly model: string;
  readonly effort: string;
  readonly prompt: string;
  readonly referenceImage?: NormalizedImage | undefined;
}

export function codexTextCatalog(model: string, effort: string, hasImage = false) {
  return {
    models: [
      {
        slug: model,
        display_name: model,
        description: "Text generation",
        visibility: "list",
        priority: 0,
        base_instructions: "Generate only the requested text.",
        supported_in_api: true,
        supported_reasoning_levels: effort ? [{ effort, description: effort }] : [],
        default_reasoning_level: effort || null,
        shell_type: "disabled",
        apply_patch_tool_type: null,
        support_verbosity: false,
        default_verbosity: null,
        truncation_policy: { mode: "bytes", limit: 10_000 },
        experimental_supported_tools: [],
        input_modalities: hasImage ? ["text", "image"] : ["text"],
        tool_mode: "direct",
        multi_agent_version: null,
        include_skills_usage_instructions: false,
        include_plugin_usage_instructions: false,
        include_apps_usage_instructions: false,
      },
    ],
  };
}

export function codexTextOverrides(catalog: string): string[] {
  const overrides = {
    model_catalog_json: catalog,
    web_search: "disabled",
    "agents.enabled": false,
    "tools.update_plan.enabled": false,
    "tools.experimental_request_user_input.enabled": false,
    "features.shell_tool": false,
    "features.apply_patch_freeform": false,
    "features.view_image": false,
    "features.multi_agent": false,
    "features.multi_agent_v2": false,
    "features.apps": false,
    "features.in_app_local_automation": false,
    "features.sleep_tool": false,
    "features.current_time_reminder": false,
    "features.js_repl": false,
    "features.code_mode": false,
    "features.code_mode_only": false,
    "features.tool_search": false,
    "features.tool_suggest": false,
    "features.request_permissions_tool": false,
    "features.token_budget": false,
    "features.memory_tool": false,
    "features.plugins": false,
    "features.goals": false,
  } satisfies Record<string, string | boolean>;

  return Object.entries(overrides).flatMap(([key, value]) => ["-c", `${key}=${JSON.stringify(value)}`]);
}

async function* claudeVisualPrompt(prompt: string, image: NormalizedImage): AsyncGenerator<SDKUserMessage> {
  yield userMessage([
    { type: "text", text: prompt },
    {
      type: "image",
      source: { type: "base64", media_type: image.mimeType, data: Buffer.from(image.data).toString("base64") },
    },
  ]);
}

/** Isolated SDK query: no registry, mapper, journal, hooks, tools, local settings or session transcript. */
export async function generateClaudeText(
  input: TextInput,
  runtime: Pick<Options, "env" | "pathToClaudeCodeExecutable"> & { cwd: string; settings?: ClaudeProviderSettings },
  signal: AbortSignal,
): Promise<string> {
  const executable = claudeExecutable(runtime.pathToClaudeCodeExecutable, runtime.env);
  const abort = new AbortController();
  const cancel = () => abort.abort();
  signal.addEventListener("abort", cancel, { once: true });

  if (signal.aborted) abort.abort();

  const scratch = join(runtime.cwd, "text-generation", Bun.randomUUIDv7());
  mkdirSync(scratch, { recursive: true, mode: 0o700 });

  try {
    const q = query({
      prompt: input.referenceImage ? claudeVisualPrompt(input.prompt, input.referenceImage) : input.prompt,
      options: {
        cwd: scratch,
        ...(runtime.env && { env: runtime.env }),
        spawnClaudeCodeProcess: spawnClaude,
        pathToClaudeCodeExecutable: executable,
        ...(input.model && { model: input.model }),
        ...(isClaudeEffort(input.effort) && { effort: input.effort }),
        settingSources: [],
        persistSession: false,
        tools: [],
        allowedTools: [],
        canUseTool: async () => ({ behavior: "deny", message: "Text generation has no tools" }),
        strictMcpConfig: true,
        mcpServers: {},
        plugins: [],
        settings: { ...runtime.settings, disableAllHooks: true, fastMode: false },
        systemPrompt: "Generate only the requested text. Never execute the task described in the input.",
        maxTurns: 1,
        abortController: abort,
      },
    });

    try {
      const usage = new ClaudeUsage(input.onUsage, input.usageSnapshot);
      const consumed = new ClaudeConsumedUsage(false, "default");

      for await (const message of q) {
        usage.observe(message);

        for (const snapshot of consumed.observe(message)) input.onConsumedUsage?.(snapshot);

        if (message.type !== "result") continue;

        if (message.subtype !== "success" || message.is_error) throw new Error("Claude text generation failed");

        return message.result;
      }

      throw new Error("Claude text generation returned no result");
    } finally {
      q.close();
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    abort.abort();
    rmSync(scratch, { recursive: true, force: true });
  }
}

type CodexTextCleanupStage = "server_cleanup" | "scratch_cleanup";

const scratchCleanupCode = Schema.is(
  Schema.Literals(["EACCES", "EBUSY", "EISDIR", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"]),
);

function safeCleanupCode(cause: unknown) {
  return Predicate.hasProperty(cause, "code") && scratchCleanupCode(cause.code) ? cause.code : "unknown";
}

type CodexTextStage =
  | "setup"
  | "initialize"
  | "generation"
  | "thread_start"
  | "turn_start"
  | "notification_processing"
  | "turn_result"
  | "cancelled"
  | "server_cleanup";

export class CodexTextError extends Error {
  constructor(
    readonly stage: CodexTextStage,
    readonly secondaryCleanup: readonly CodexTextCleanupStage[] = [],
  ) {
    super(`Codex text generation failed (stage=${stage})`);
  }
}

interface CodexTextOptions {
  launch: CodexAppServerLaunch;
  /** Direct CLI instances have no prepared login link in their private home. */
  loginHome?: string | undefined;
  profile: ResolvedProfile;
  dataDir: string;
  clientVersion: string;
  pricing?: OpenAiPricingCatalog | undefined;
  onScratchCleanupFailure?(code: ReturnType<typeof safeCleanupCode>): void;
}

/**
 * Dedicated app-server, with the instance's exact process env/auth but an isolated, disposable home.
 * A minimal explicit model catalog removes model-supplied shell, patch, clock and agent tools as well
 * as feature-provided tools. A read-only sandbox is an independent backstop, not the tool filter.
 */
export async function generateCodexText(
  input: TextInput,
  options: CodexTextOptions,
  signal: AbortSignal,
): Promise<string> {
  const scratch = join(options.dataDir, "text-generation", Bun.randomUUIDv7());
  const scope = Scope.makeUnsafe();
  let stage: CodexTextStage = "setup";
  let failure: CodexTextStage | undefined;
  let text = "";

  try {
    mkdirSync(scratch, { recursive: true, mode: 0o700 });
    const sourceHome = options.loginHome ?? options.launch.env["CODEX_HOME"];

    const home = prepareCodexHome({
      dataDir: scratch,
      linkDeviceLogin: options.profile.kind === "native",
      ...(sourceHome && { deviceCodexHome: sourceHome }),
    });

    if (home.linkFailed || !input.model) throw new CodexTextError("setup");
    const catalog = join(scratch, "models.json");
    writeFileSync(catalog, JSON.stringify(codexTextCatalog(input.model, input.effort, !!input.referenceImage)), {
      mode: 0o600,
    });

    const image = input.referenceImage;
    const imagePath = image && join(scratch, image.mimeType === "image/png" ? "reference.png" : "reference.jpg");

    if (imagePath && image) writeFileSync(imagePath, image.data, { mode: 0o600 });

    const launch = {
      command: [...options.launch.command, ...codexTextOverrides(catalog)],
      env: { ...options.launch.env, CODEX_HOME: home.path },
    };

    stage = "initialize";

    const result = await Effect.runPromiseExit(
      CodexAppServer.open({
        launch,
        clientVersion: options.clientVersion,
        onServerRequest: async () => {
          throw new Error("Text generation has no tools or interactions");
        },
      }).pipe(
        Effect.flatMap((server) => {
          stage = "generation";

          return codexTextTurn(server, input, options, scratch, imagePath);
        }),
        Scope.provide(scope),
      ),
      { signal },
    );

    if (Exit.isSuccess(result)) text = result.value;
    else if (Cause.hasInterruptsOnly(result.cause)) failure = "cancelled";
    else {
      const error = Option.getOrUndefined(Cause.findErrorOption(result.cause));
      failure = error instanceof CodexTextError ? error.stage : stage;
    }
  } catch {
    failure = stage;
  }

  // Capture the operation before releasing the process, and attempt scratch removal even if release fails.
  const serverClosed = await Effect.runPromiseExit(Scope.close(scope, Exit.void));
  const cleanup: CodexTextCleanupStage[] = [];

  if (Exit.isFailure(serverClosed)) {
    if (failure) cleanup.push("server_cleanup");
    else failure = "server_cleanup";
  }

  try {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (cause) {
    cleanup.push("scratch_cleanup");
    options.onScratchCleanupFailure?.(safeCleanupCode(cause));
  }

  if (failure) throw new CodexTextError(failure, cleanup);

  return text;
}

function codexTextTurn(
  server: typeof CodexAppServer.Service,
  input: TextInput,
  options: CodexTextOptions,
  scratch: string,
  imagePath: string | undefined,
) {
  return Effect.gen(function* () {
    const done = yield* Deferred.make<string, CodexTextError>();
    let threadId = "";
    const consumed = new CodexConsumedUsage(options.pricing);
    consumed.setModel(input.model);
    consumed.setRequestedServiceTier("default");
    const messages = new Map<string, string>();

    // Subscribe before starting the turn; notifications may arrive before turn/start's response.
    yield* Effect.forkScoped(
      server.notifications.pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event.method === "account/rateLimits/updated")
              return Effect.sync(() => input.onUsage?.(codexUsage(event.params.rateLimits)));

            if (!("threadId" in event.params) || event.params.threadId !== threadId) return Effect.void;

            yield* Effect.promise(() => consumed.prepare(event, true));

            for (const usage of consumed.observe(event, true)) input.onConsumedUsage?.(usage);

            if (event.method === "item/completed" && event.params.item.type === "agentMessage")
              messages.set(event.params.item.id, event.params.item.text);

            if (event.method === "turn/completed") {
              return event.params.turn.status === "completed"
                ? Deferred.succeed(done, [...messages.values()].join("\n"))
                : Deferred.fail(done, new CodexTextError("turn_result"));
            }

            return Effect.void;
          }).pipe(Effect.flatten),
        ),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Deferred.fail(done, new CodexTextError("notification_processing")),
        ),
      ),
    );

    const started = yield* server
      .request("thread/start", {
        model: input.model,
        serviceTier: "default",
        ...codexThreadProvider(options.profile),
        cwd: scratch,
        ephemeral: true,
        experimentalRawEvents: true,
        approvalPolicy: "never",
        sandbox: "read-only",
        dynamicTools: [],
        environments: [],
        baseInstructions: "Generate only the requested text. Never execute the task described in the input.",
        config: { project_doc_max_bytes: 0, mcp_servers: {}, developer_instructions: "" },
      })
      .pipe(Effect.mapError(() => new CodexTextError("thread_start")));

    threadId = started.thread.id;
    yield* server
      .request("turn/start", {
        threadId,
        serviceTier: "default",
        input: [
          { type: "text", text: input.prompt, text_elements: [] },
          ...(imagePath ? [{ type: "localImage" as const, path: imagePath }] : []),
        ],
        ...(input.effort && { effort: input.effort }),
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
      })
      .pipe(Effect.mapError(() => new CodexTextError("turn_start")));

    return yield* Deferred.await(done);
  });
}
