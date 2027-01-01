import type { v2 } from "@canopy/codex-protocol";
import { PermissionMode } from "@canopy/contracts";
import { browserOnlyTools } from "@canopy/domain";
import { Effect, Option, Schema } from "effect";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { codexBotCatalog } from "../../bots/codex-catalog.ts";
import { browserBusTools } from "./browser-only.ts";
import { codexTurnPermissions } from "./permissions.ts";
import { CodexThreadError, type CodexThreadContext } from "./thread-types.ts";

type Browser = NonNullable<CodexThreadContext["options"]["browser"]>;

const rejected = (browser: Browser, message: string) =>
  new CodexThreadError({ threadId: browser.threadId, operation: "browser-only", message });

const disabled = Schema.Literal(false);

const restrictedConfig = Schema.is(
  Schema.Struct({
    config: Schema.Struct({
      model_provider: Schema.String,
      model_catalog_json: Schema.String,
      cli_auth_credentials_store: Schema.Literal("ephemeral"),
      web_search: Schema.Literal("disabled"),
      project_doc_max_bytes: Schema.Literal(0),
      agents: Schema.Struct({ enabled: disabled }),
      skills: Schema.Struct({ include_instructions: disabled, bundled: Schema.Struct({ enabled: disabled }) }),
      mcp_servers: Schema.JsonObject,
      features: Schema.Struct({
        shell_tool: disabled,
        apply_patch_freeform: disabled,
        view_image: disabled,
        image_generation: disabled,
        multi_agent: disabled,
        multi_agent_v2: disabled,
        apps: disabled,
        in_app_local_automation: disabled,
        sleep_tool: disabled,
        current_time_reminder: disabled,
        token_budget: disabled,
        js_repl: disabled,
        code_mode: disabled,
        code_mode_only: disabled,
        tool_search: disabled,
        tool_suggest: disabled,
        request_permissions_tool: disabled,
        memory_tool: disabled,
        plugins: disabled,
        goals: disabled,
        hooks: disabled,
        skip_host_skill_discovery: Schema.Literal(true),
      }),
    }),
  }),
);

const singleModel = Schema.is(
  Schema.Struct({
    data: Schema.Tuple([
      Schema.Struct({
        model: Schema.String,
        isDefault: Schema.Literal(true),
        multiAgentVersion: Schema.optionalKey(Schema.Null),
        supportedReasoningEfforts: Schema.Array(Schema.Struct({ reasoningEffort: Schema.String })),
      }),
    ]),
    nextCursor: Schema.Null,
  }),
);

/** Check the app-server's effective configuration and its actual model list, including on warm turns. */
export function verifyBrowserConfig(ctx: CodexThreadContext, browser: Browser) {
  const denied = () => rejected(browser, "Codex could not confirm the browser-only configuration and model catalog.");

  return Effect.gen(function* () {
    const response = yield* ctx.codex.request("config/read", { cwd: browser.cwd });

    if (
      !restrictedConfig(response) ||
      response.config.model_provider !== browser.modelProvider ||
      response.config.model_catalog_json !== browser.catalog ||
      Object.keys(response.config.mcp_servers).length
    )
      return yield* denied();

    const catalog = yield* Effect.try(() => readFileSync(browser.catalog, "utf8"));

    if (catalog !== JSON.stringify(codexBotCatalog(browser.model, "", undefined))) return yield* denied();

    const models = yield* ctx.codex.request("model/list", { includeHidden: true });

    if (!singleModel(models) || models.data[0].model !== browser.model) return yield* denied();
  }).pipe(Effect.timeout("10 seconds"), Effect.mapError(denied));
}

export function confirmsBrowserSession(
  browser: Browser,
  response: v2.ThreadStartResponse | v2.ThreadResumeResponse | v2.ThreadForkResponse,
  provider = browser.modelProvider,
) {
  return (
    !!response?.thread?.id &&
    response.model === browser.model &&
    response.modelProvider === provider &&
    !!response.cwd &&
    relative(browser.cwd, response.cwd) === "" &&
    response.instructionSources?.length === 0 &&
    response.approvalPolicy === "never" &&
    response.sandbox?.type === "readOnly" &&
    response.sandbox.networkAccess === false
  );
}

const namedFunction = Schema.Struct({ type: Schema.Literal("function"), name: Schema.String });

const inference = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      model: Schema.String,
      tools: Schema.Array(
        Schema.Union([
          Schema.Struct({
            type: Schema.Literal("function"),
            name: Schema.Literals(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]),
          }),
          Schema.Struct({
            type: Schema.Literal("namespace"),
            name: Schema.Literals(["mcp__agent_browser", "mcp__canopy_connectors"]),
            tools: Schema.Array(namedFunction),
          }),
        ]),
      ),
    }),
  ),
);

function restrictedInference(model: string, body: string) {
  const parsed = Option.getOrUndefined(inference(body));

  if (!parsed || parsed.model !== model) return false;
  const { tools } = parsed;

  if (new Set(tools.map((tool) => tool.name)).size !== tools.length) return false;

  const browser = tools.find((tool) => tool.name === "mcp__agent_browser");
  const bus = tools.find((tool) => tool.name === "mcp__canopy_connectors");

  return (
    browser?.type === "namespace" &&
    bus?.type === "namespace" &&
    browser.tools.some((tool) => tool.name === "agent_browser_open") &&
    browser.tools.some((tool) => tool.name === "agent_browser_snapshot") &&
    browser.tools.every((tool) => browserOnlyTools.includes(tool.name)) &&
    bus.tools.length === browserBusTools.length &&
    browserBusTools.every(({ name }) => bus.tools.some((tool) => tool.name === name))
  );
}

// The app-server's MCP listing omits built-in tools. Inspect what this very process puts
// on the wire, on an ephemeral thread with a one-use provider and no owner input.
function localProbe(model: string) {
  const provider = "canopy_probe_" + crypto.randomUUID().replaceAll("-", "");
  const path = "/" + crypto.randomUUID();
  const checked = Promise.withResolvers<boolean>();

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 4 * 1024 * 1024,
    async fetch(request) {
      if (request.method !== "POST" || new URL(request.url).pathname !== path + "/responses")
        return new Response(null, { status: 404 });

      const body = await request.text().catch(() => "");
      checked.resolve(!request.headers.has("authorization") && restrictedInference(model, body));

      return new Response(
        'data: {"type":"response.completed","response":{"id":"probe","status":"completed","output":[]}}\n\n',
        {
          headers: { "content-type": "text/event-stream" },
        },
      );
    },
  });

  return {
    provider,
    config: {
      name: "Canopy Browser",
      base_url: server.url.origin + path,
      wire_api: "responses",
      supports_websockets: false,
      requires_openai_auth: false,
      request_max_retries: 0,
      stream_max_retries: 0,
    },
    checked: checked.promise,
    close: () => server.stop(true),
  };
}

export function probeBrowserTools(ctx: CodexThreadContext, browser: Browser, params: v2.ThreadStartParams) {
  const denied = () => rejected(browser, "Codex could not verify the browser-only tool catalog. No task was sent.");

  return Effect.gen(function* () {
    const probe = yield* Effect.acquireRelease(
      Effect.try(() => localProbe(browser.model)),
      (probe) => Effect.promise(probe.close),
    );

    const response = yield* ctx.codex.request("thread/start", {
      ...params,
      ephemeral: true,
      experimentalRawEvents: true,
      modelProvider: probe.provider,
      config: { ...params.config, model_providers: { [probe.provider]: probe.config } },
    });

    const threadId = response?.thread?.id;

    if (!threadId || ctx.byCodex.has(threadId)) return yield* denied();
    yield* Effect.addFinalizer(() =>
      ctx.codex.request("thread/unsubscribe", { threadId }).pipe(Effect.timeout("2 seconds"), Effect.ignore),
    );

    if (!confirmsBrowserSession(browser, response, probe.provider) || response.thread.ephemeral !== true)
      return yield* denied();

    yield* ctx.codex.request("turn/start", {
      threadId,
      model: browser.model,
      input: [{ type: "text", text: "Check tool availability.", text_elements: [] }],
      ...codexTurnPermissions(PermissionMode.READ_ONLY),
    });

    if (!(yield* Effect.promise(() => probe.checked))) return yield* denied();
  }).pipe(Effect.scoped, Effect.timeout("15 seconds"), Effect.mapError(denied));
}
