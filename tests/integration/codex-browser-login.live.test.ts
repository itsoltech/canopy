import { expect, test } from "bun:test";
import { mkdirSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { AgentTool, PermissionMode, Provider, ProviderProfileKind, type ThreadSpec } from "@canopy/contracts";
import { PROJECT_SECRET_LEASES } from "@canopy/domain";
import { PROJECT_LOGINS } from "@canopy/domain/project-logins";
import { LOCAL_AUTOMATION_COMPLETION_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentTools } from "../../apps/worker/src/agent-tools/index.ts";
import { resolveLauncher } from "../../apps/worker/src/agent-tools/paths.ts";
import { automationMcp } from "../../apps/worker/src/providers/local-automation.ts";
import { decodeJson } from "../../apps/worker/src/providers/json.ts";
import { projectSecretGuard } from "../../apps/worker/src/runtime/project-secret-guard.ts";
import { ThreadSecretFiles } from "../../apps/worker/src/runtime/thread-secrets.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const temp = tempDirs();
const login = "FIXTURE_LOGIN";
const username = "fixture-user";
const proxy = "fixture-proxy";
const live = process.env["CANOPY_LIVE"] === "1" && process.env["CANOPY_LIVE_CODEX_BROWSER_LOGIN"] === "1";

function fixtureSite(password: string) {
  const expectedHeader = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  let authorizedVisits = 0;

  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;

      if (path === "/public")
        return new Response("<title>Public fixture</title>", { headers: { "Content-Type": "text/html" } });

      if (path !== "/private") return new Response(null, { status: 404 });

      if (request.headers.get("authorization") !== expectedHeader)
        return new Response(null, { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Fixture"' } });
      authorizedVisits++;

      return new Response("<title>Authorized fixture</title>", { headers: { "Content-Type": "text/html" } });
    },
  });

  return {
    site,
    url: new URL("private", site.url),
    authorizedVisits: () => authorizedVisits,
    containsCredential: (result: string) =>
      [password, username, expectedHeader.slice("Basic ".length)].some((value) => result.includes(value)),
  };
}

async function setupProject(
  gw: ScriptedTestGateway,
  manager: AgentTools,
  origin: string,
  password: string,
  rootPath: string,
) {
  const report = await manager.probe();
  expect(report.tools?.find((tool) => tool.tool === AgentTool.BROWSER)).toMatchObject({ installed: true, ready: true });
  gw.worker.link.send({ case: "agentToolsReport", value: report });
  gw.worker.holdTurns = true;

  await gw.api.saveProviderInstance({
    harness: Provider.CODEX,
    id: proxy,
    label: "Fixture proxy",
    kind: ProviderProfileKind.CLIPROXYAPI,
    create: true,
    baseUrl: origin,
    apiKey: "fixture-provider-key",
    workerIds: [gw.workerId],
  });
  expect(
    await eventually(async () => {
      const { workers } = await gw.api.getOverview({});
      const worker = workers.find((item) => item.id === gw.workerId);

      return Boolean(
        worker?.agentTools.some(({ tool }) => tool?.tool === AgentTool.BROWSER && tool.ready) &&
        worker.providerInstances.some((instance) => instance.id === proxy && instance.available),
      );
    }, Boolean),
  ).toBe(true);
  await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.BROWSER, enabled: true });

  const projectId = (await gw.api.createProject({ name: "Browser login fixture" })).project!.id;

  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath })).workspace!.id;

  await gw.api.putProjectLogin({
    projectId,
    name: login,
    password,
    login: { websites: [origin], username, askEachTime: true },
  });

  return { projectId, workspaceId };
}

async function beginTurn(
  gw: ScriptedTestGateway,
  placement: { projectId: string; workspaceId: string },
  providerProfileId: string,
) {
  const { thread } = await gw.api.createThread({
    ...placement,
    provider: Provider.CODEX,
    providerProfileId,
    permissionMode: PermissionMode.FULL_AUTO,
  });

  const threadId = thread!.id;
  await gw.worker.createdThread(threadId);
  const { turn } = await gw.api.sendMessage({ threadId, text: "Sign in to the local fixture." });
  const turnId = turn!.id;
  expect(
    await eventually(
      () => gw.runtime.runPromise(GatewayStore.use((store) => store.runningTurn(threadId))),
      (running) => running?.id === turnId,
    ),
  ).toMatchObject({ id: turnId });

  const start = gw.worker.commands.find((command) => command.case === "startTurn" && command.value.turnId === turnId);

  if (start?.case !== "startTurn") throw new Error("The fixture worker did not receive the turn");
  const spec = start.value.profiledThread?.thread ?? start.value.thread;

  if (!spec) throw new Error("The fixture worker did not receive the thread specification");
  expect(spec.providerProfileId || "native").toBe(providerProfileId);
  expect(spec.localMcpTools).toContain(AgentTool.BROWSER);

  return { spec, turnId };
}

function browserBridge(gw: ScriptedTestGateway, manager: AgentTools, spec: ThreadSpec, turnId: string) {
  return automationMcp(
    {
      localMcpServers: (tools, threadId, defaults) => manager.localMcpServers(tools, threadId, defaults),
      callTool: async (call, _signal, admitted) => {
        const result = await gw.worker.callTool({
          callId: call.callId,
          threadId: call.threadId,
          turnId: call.turnId,
          tool: call.toolName,
          args: decodeJson(JSON.parse(call.argumentsJson)),
          ...(call.expiresAt && { expiresAt: timestampDate(call.expiresAt) }),
        });

        if (!result.isError && call.toolName === "authorize_local_automation")
          admitted?.(
            () => gw.worker.link.send({ case: "localAutomationFinished", value: { callId: call.callId } }),
            () => gw.worker.started.has(turnId),
          );

        return result;
      },
    },
    spec,
    () => turnId,
  );
}

function deniedLoginReason(content: string): string {
  if (content.includes("requires the local Chrome session")) return "local Chrome connection unavailable";

  if (content.includes("Could not initialize Basic Auth")) return "Basic Auth initialization failed";

  if (content.includes("only from an allowed Agent Browser login action"))
    return "gateway did not admit the login action";

  if (content.includes("Waiting for the owner")) return "gateway unexpectedly asked for consent";

  return "unexpected rejection";
}

function browserLaunchReason(text: string): string {
  if (/Chrome not found/i.test(text)) return "Chrome unavailable";

  if (/private desktop|CreateDesktop/i.test(text)) return "private desktop unavailable";

  if (/daemon.{0,50}(not start|failed|not ready)|Failed to start.{0,30}daemon/i.test(text))
    return "daemon failed to start";

  if (/Failed to launch Chrome|Chrome.{0,30}exited/i.test(text)) return "Chrome launch failed";

  if (/timed out|timeout/i.test(text)) return "launch timed out";

  return "unclassified launch error";
}

async function browserPhase<A>(phase: string, operation: Promise<A>): Promise<A> {
  try {
    return await operation;
  } catch {
    throw new Error(`The Browser MCP fixture failed during ${phase}`);
  }
}

async function useLogin(
  gw: ScriptedTestGateway,
  manager: AgentTools,
  { spec, turnId }: Awaited<ReturnType<typeof beginTurn>>,
  fixture: ReturnType<typeof fixtureSite>,
  files: ThreadSecretFiles,
) {
  const { threadId } = spec;
  files.beginProjectTurn(threadId, turnId);
  expect(projectSecretGuard(threadId).isReady()).toBe(false);
  const bridge = browserBridge(gw, manager, spec, turnId);
  const server = bridge?.servers[0];

  if (!bridge || !server) throw new Error("The fixture thread has no Browser MCP bridge");
  const client = new Client({ name: "Codex Browser login fixture", version: "1" });

  try {
    await browserPhase(
      "connection setup",
      client.connect(
        new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } }),
      ),
    );

    const callBrowser = (name: string, args: Record<string, string> = {}) =>
      client.callTool({ name, arguments: args }, undefined, {
        timeout: 55_000,
      });

    const publicPage = new URL("/public", fixture.url);

    const launched = await browserPhase(
      "starting a local browser",
      callBrowser("agent_browser_open", { url: publicPage.href }),
    );

    if (launched.isError)
      throw new Error(
        `The Browser MCP fixture could not open a local browser: ${browserLaunchReason(JSON.stringify(launched))}`,
      );

    const open = (url: URL) => callBrowser("agent_browser_open_with_basic_auth", { url: url.href, login });
    const before = fixture.authorizedVisits();
    const disallowed = new URL(fixture.url);
    disallowed.hostname = "localhost";
    const denied = await browserPhase("the disallowed-origin request", open(disallowed));

    expect(denied.isError).toBe(true);
    const explanation = JSON.stringify(denied.content);

    if (!explanation.includes(`Login ${login} is not for ${disallowed.origin}`))
      throw new Error(`The fixture expected the origin check to refuse the login: ${deniedLoginReason(explanation)}`);
    expect(fixture.authorizedVisits()).toBe(before);

    const approval = async () => {
      const pending = await eventually(
        async () => {
          const secrets = await gw.runtime.runPromise(
            GatewayStore.use((store) => store.threadSecrets(gw.userId, threadId)),
          );

          return secrets.find((secret) => secret.status === "pending" && secret.access === "browser");
        },
        Boolean,
        10_000,
      );

      if (!pending) throw new Error("The browser login did not ask for owner consent");
      expect(fixture.authorizedVisits()).toBe(before);
      expect(readdirSync(files.root)).toEqual([]);
      await gw.api.answerThreadSecret({ requestId: pending.requestId });
    };

    const [opened, consent] = await Promise.allSettled([
      browserPhase("the authorized-origin request", open(fixture.url)),
      approval(),
    ]);

    if (opened.status === "rejected") throw opened.reason;

    if (consent.status === "rejected") throw consent.reason;
    expect(opened.value.isError).toBeFalsy();
    expect(opened.value.content).toEqual([{ type: "text", text: "Opened the page." }]);
    expect(opened.value.structuredContent).toBeUndefined();
    expect(fixture.authorizedVisits()).toBeGreaterThan(before);
    expect(fixture.containsCredential(JSON.stringify(opened.value))).toBe(false);
    expect(readdirSync(files.root)).toEqual([]);
  } finally {
    try {
      await client.close();
      await bridge.close();
      await manager.closeThread(threadId);
    } finally {
      files.finishProjectTurn(threadId, turnId);
      gw.worker.finish(threadId, turnId);
    }
  }
}

test.skipIf(!live)(
  "Codex native and CLIProxyAPI use the same authorized Windows Browser login",
  async () => {
    if (process.platform !== "win32") throw new Error("Run the Windows Browser login contract on Windows");
    const cli = process.env["CANOPY_LIVE_BROWSER"];

    if (!cli) throw new Error("Set CANOPY_LIVE_BROWSER to the pinned Agent Browser launcher");
    expect(extname(resolveLauncher(cli, "agent-browser"))).toBe(".exe");
    const root = temp("canopy-codex-browser-login-");
    const workspace = join(root, "workspace");
    const password = `fixture-${crypto.randomUUID()}`;
    const fixture = fixtureSite(password);
    const files = new ThreadSecretFiles(join(root, "worker"));

    const manager = new AgentTools({
      dataDir: root,
      env: process.env,
      probe: { which: (name) => (name === "agent-browser" ? cli : null) },
      projectLogins: () => files,
      send: () => {},
      progress: () => {},
    });

    let gw: ScriptedTestGateway | undefined;
    const memoryLeases = new Set<string>();

    try {
      mkdirSync(workspace);
      gw = await startScriptedSqliteTestGateway({
        worker: {
          hello: {
            host: { os: "win32" },
            capabilities: [
              PROJECT_SECRET_LEASES,
              PROJECT_LOGINS,
              "agent_tools_v1",
              LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
            ],
          },
          onSecretDelivery: (delivery) => {
            const receipt = files.apply(delivery);

            if (!delivery.remove && delivery.memoryOnly && receipt.applied && receipt.file === "")
              memoryLeases.add(delivery.requestId);

            return receipt;
          },
        },
      });
      const placement = await setupProject(gw, manager, fixture.url.origin, password, workspace);

      for (const profile of ["native", proxy]) {
        await useLogin(gw, manager, await beginTurn(gw, placement, profile), fixture, files);
      }

      expect(memoryLeases.size).toBe(2);
    } finally {
      try {
        await manager.close();
      } finally {
        try {
          await gw?.close();
        } finally {
          files.close();
          await fixture.site.stop(true);
        }
      }
    }
  },
  120_000,
);
