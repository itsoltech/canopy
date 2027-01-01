import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { toJsonString } from "@bufbuild/protobuf";
import { AgentTool, bots, InteractionKind, ItemStatus, Provider, type ui } from "@canopy/contracts";
import { objectsOf, parseObject, str } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { eventually, watchUntil, type ScriptedTestGateway } from "./gateway.ts";
import { startScriptedSqliteTestGateway } from "./gateway-sqlite.ts";
import { liveProxyReady, useLiveProxy } from "./live.ts";
import { checkPrivate, type Shop, type Thread } from "./browser-handoff-preview.ts";
import { snapshot } from "./thread-move.ts";

const temp = tempDirs();
export const model = process.env["CANOPY_LIVE_CODEX_MODEL"] || "gpt-6.1-sol";
export const profile = "cliproxyapi";

// Provider errors, raw frames, model output and worker diagnostics must stay out of test logs.
export async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Browser handoff failed during ${stage} (details redacted)`);
  }
}

async function startWorker(gw: ScriptedTestGateway, repo: string, browserArgs?: string) {
  const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
  const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];
  const browser = process.env["CANOPY_LIVE_BROWSER"];
  const chrome = process.env["CANOPY_LIVE_CHROME"];

  if (!url || !key || !browser || !isAbsolute(browser) || (chrome && !isAbsolute(chrome)))
    throw new Error("Provide the live proxy settings and absolute executable paths");

  const home = temp("canopy-ab-");
  const bin = temp("canopy-browser-bin-");
  const data = temp("canopy-browser-data-");
  const config = join(home, "worker.json");
  const launcher = join(bin, "agent-browser");
  symlinkSync(browser, launcher);

  // doctor checks for an installed Chrome on PATH separately from its actual launch.
  if (chrome) symlinkSync(chrome, join(bin, "google-chrome"));
  const { workerId, credential } = await gw.addWorker("Checkout");
  await useLiveProxy(gw, workerId, { url, key, allowedRoots: [repo], harnesses: [Provider.CODEX] });
  writeFileSync(
    config,
    JSON.stringify({
      gateway_url: gw.grpcUrl,
      worker_id: workerId,
      credential,
      data_dir: data,
      full_access: false,
    }),
    { mode: 0o600 },
  );

  // Keep the worker, CLI and browser session away from the calling user's homes and credentials.
  const env = {
    HOME: home,
    USERPROFILE: home,
    PATH: [bin, process.env["PATH"]].join(delimiter),
    VOLTA_HOME: process.env["VOLTA_HOME"],
    TMPDIR: temp("t-"),
    AGENT_BROWSER_SOCKET_DIR: temp("ab-"),
    AGENT_BROWSER_EXECUTABLE_PATH: chrome,
    AGENT_BROWSER_ARGS: browserArgs,
  };

  const spawnWorker = () =>
    Bun.spawn([process.execPath, join(import.meta.dir, "../../../apps/worker/src/main.ts"), "--config", config], {
      cwd: home,
      env,
      stdout: "ignore",
      stderr: "ignore",
    });

  let child = spawnWorker();

  async function stop(threadIds: string[]) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await child.exited;

    // The daemon outlives the worker. Close only this fixture's private sessions.
    for (const threadId of threadIds) {
      const close = Bun.spawn([launcher, "--session", threadId, "close"], {
        env,
        cwd: home,
        stdout: "ignore",
        stderr: "ignore",
        timeout: 20_000,
      });

      if ((await close.exited) !== 0) throw new Error("Browser cleanup failed");
    }
  }

  return {
    workerId,
    launcher,
    data,
    session(botId: string) {
      using db = new Database(join(data, "journal.db"), { readonly: true });

      return db
        .query<{ id: string; ref: number; sessions: number }, [string]>(
          "SELECT session_id id, rowid ref, count(*) OVER () sessions FROM native_session_ends WHERE thread_id=? AND harness='codex' ORDER BY rowid DESC LIMIT 1",
        )
        .get(botId);
    },
    close: stop,
    async restart(threadId: string) {
      const online = async () => (await gw.api.getOverview({})).workers.find((w) => w.id === workerId)?.online;
      const previous = child.pid;
      expect(await online()).toBe(true);
      await stop([threadId]);
      expect(await eventually(online, (state) => state === false, 30_000)).toBe(false);
      child = spawnWorker();
      expect(child.pid !== previous).toBe(true);
      expect(await eventually(online, Boolean, 60_000)).toBe(true);
      await liveProxyReady(gw, workerId, [Provider.CODEX]);
    },
  };
}

async function prepareWorkspace(
  gw: ScriptedTestGateway,
  { workerId, launcher, session, data, restart }: Awaited<ReturnType<typeof startWorker>>,
  rootPath: string,
) {
  await liveProxyReady(gw, workerId, [Provider.CODEX]);

  const tool = await eventually(
    async () =>
      (await gw.api.getOverview({})).workers
        .find((w) => w.id === workerId)
        ?.agentTools.find((entry) => entry.tool?.tool === AgentTool.BROWSER)?.tool,
    Boolean,
    60_000,
  );

  if (!tool?.ready || tool.version !== tool.activeVersion || realpathSync(tool.path) !== realpathSync(launcher))
    throw new Error("The requested pinned Agent Browser is not ready");
  await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.BROWSER, enabled: true });
  await gw.api.setInstanceModels({ harness: Provider.CODEX, id: profile, models: { custom: [model] } });
  const projectId = (await gw.api.createProject({ name: "Checkout" })).project!.id;
  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId, rootPath })).workspace!.id;

  return { gw, workerId, projectId, workspaceId, session, data, restart };
}

export type Workspace = Awaited<ReturnType<typeof prepareWorkspace>>;

export async function completed({ gw, threadId }: Thread, matches: (t: ui.Turn) => boolean) {
  const terminal = (t: ui.Turn) => matches(t) && ["completed", "failed", "cancelled", "interrupted"].includes(t.status);
  await watchUntil(
    gw.api,
    threadId,
    (updates) => {
      const change = updates.at(-1)?.change;

      return change?.case === "snapshot"
        ? change.value.turns.some(terminal)
        : change?.case === "turn" && terminal(change.value);
    },
    undefined,
    180_000,
  );
  const state = await snapshot(gw, threadId);
  const turn = state.turns.find(terminal);

  if (!turn || turn.status !== "completed" || turn.model !== model) throw new Error("Expected completed model turn");

  const items = state.items.flatMap((entry) => (entry.turnId === turn.id && entry.item ? [entry.item] : []));
  const answer = items.flatMap((i) => (i.content.case === "agentMessage" ? [i.content.value.text] : [])).at(-1) ?? "";

  const browser = items.flatMap((i) =>
    i.content.case === "toolCall" &&
    i.content.value.server === "agent_browser" &&
    i.status === ItemStatus.COMPLETED &&
    !i.content.value.isError
      ? [i.content.value]
      : [],
  );

  return { state, turn, answer, browser, session: state.thread?.providerThreadId };
}

export function checkQuestion({ state, turn }: Awaited<ReturnType<typeof completed>>) {
  expect(state.interactions.length).toBe(1);
  const request = state.interactions[0]!;
  expect(request.kind).toBe(InteractionKind.QUESTION);
  expect(request.toolName).toBe("ask_user");
  expect(request.turnId).toBe(turn.id);
  expect(request.routedTo).toBe("human");
  expect(request.status).toBe("pending");
  expect(request.asynchronous).toBe(true);
  const body = parseObject(request.requestJson);
  expect(body["browser_handoff"] === true && body["wait"] === false).toBe(true);
  const questions = objectsOf(body["questions"]);
  expect(questions.length).toBe(1);
  const question = questions[0]!;
  expect(str(question["question"]).trim().length).toBeGreaterThan(0);
  expect(question["id"] === "browser" && question["header"] === "Browser" && question["kind"] === "single_choice").toBe(
    true,
  );
  const options = objectsOf(question["options"]);
  expect(options.length === 1 && options[0]?.["label"] === "Return control").toBe(true);

  return request.requestId;
}

export async function privateBot({ gw, workerId }: Workspace, shop: Shop) {
  gw.core.bots.start();

  const { bot } = await redacted("private bot setup", () =>
    gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name: "Zakupy",
        workerId,
        color: "#238659",
        shape: "round",
        provider: Provider.CODEX,
        providerInstance: profile,
        model,
        effort: "low",
        approvalPolicy: "full_auto",
        threadPermission: "full_auto",
        files: false,
      },
    }),
  );

  if (!bot) throw new Error("Missing private bot");
  const botId = bot.id;

  const send = (text: string) =>
    redacted("owner message", () => gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text }));

  const wait = (stage: string, match: (m: bots.BotMessage) => boolean) =>
    redacted(stage, async () => {
      for await (const chat of gw.api.watchBotConversation({ botId }, { timeoutMs: 180_000 })) {
        checkPrivate(shop, toJsonString(bots.BotConversationSchema, chat));

        if (chat.approvals.length || chat.messages.some((m) => m.failed)) throw new Error("Unexpected interruption");
        const message = chat.messages.find(match);

        if (message) return { message, chat };
      }

      throw new Error("Conversation closed");
    });

  const replyWith = (token: string) => (m: bots.BotMessage) =>
    m.senderId === botId && m.kind === "message" && m.text.includes(token);

  return { botId, send, wait, replyWith };
}

export async function withShop<T extends Shop>(
  create: () => T | Promise<T>,
  run: (workspace: Workspace, shop: T) => Promise<void>,
) {
  const root = realpathSync(temp("canopy-checkout-"));
  const gw = await redacted("SQLite startup", () => startScriptedSqliteTestGateway({ log: () => {} }));
  let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
  let workspace: Workspace | undefined;
  let shop: T | undefined;

  try {
    shop = await redacted("local fixture", async () => create());
    const browserArgs = "browserArgs" in shop ? shop.browserArgs : undefined;
    worker = await redacted("isolated worker setup", () => startWorker(gw, root, browserArgs));
    workspace = await redacted("browser readiness and workspace", () => prepareWorkspace(gw, worker!, root));
    await run(workspace, shop);
  } finally {
    try {
      await redacted("shutdown", async () => {
        let sessions: string[] = [];

        try {
          await gw.core.bots.stop();

          if (workspace) {
            const { threads } = await gw.api.listThreads({ projectId: workspace.projectId });
            sessions = threads.map((t) => t.id);
          }
        } finally {
          await worker?.close(sessions);
        }
      });
    } finally {
      try {
        await shop?.site.stop(true);
      } finally {
        await redacted("gateway shutdown", () => gw.close());
      }
    }
  }
}
