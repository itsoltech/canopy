import { expect, test } from "bun:test";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PermissionMode, Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDirs } from "@canopy/testing";
import { Predicate, Schema } from "effect";
import { projectSecretModel } from "../../apps/worker/src/providers/fixtures/project-secret-model.ts";
import { eventually, startTestGateway, watchUntil, type TestGateway } from "./support/gateway.ts";
import { liveProxyReady, useLiveProxy } from "./support/live.ts";

const temp = tempDirs();
const prompt = "Append the pending receipt to the ledger once.";
const append = "tee -a ledger.txt < pending-receipt.txt";
const codexModel = "gpt-5.5";
const profile = "cliproxyapi";

/** The tool arguments omit the receipt. Its return in a tool result proves the command ran before the 429. */
function exhaustedCodex(receipt: string) {
  const observed = { requests: 0, rejectedWithReceipt: false };

  const outputItems = Schema.decodeUnknownSync(
    Schema.fromJsonString(
      Schema.Struct({
        input: Schema.Array(
          Schema.Struct({ type: Schema.optionalKey(Schema.String), output: Schema.optionalKey(Schema.Json) }),
        ),
      }),
    ),
  );

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;

      if (path === "/latest") return Response.json({ latest: "0.0.0", version: "0.0.0" });

      if (request.method === "GET" && path.endsWith("/models"))
        return Response.json({ data: [{ id: codexModel, object: "model", owned_by: "openai" }], models: [] });

      if (request.method !== "POST") return new Response(null, { status: 404 });
      observed.requests++;

      if (path !== "/v1/responses") return new Response(null, { status: 404 });

      if (observed.requests > 1) {
        if (!observed.rejectedWithReceipt) {
          const { input } = outputItems(await request.text());
          observed.rejectedWithReceipt = input.some(
            (item) => item.type === "function_call_output" && JSON.stringify(item.output ?? "").includes(receipt),
          );

          if (!observed.rejectedWithReceipt) return new Response("Expected the append result", { status: 400 });
        }

        return Response.json(
          { error: { type: "usage_limit_reached", message: "Fixture usage limit reached." } },
          { status: 429, headers: { "retry-after": "0" } },
        );
      }

      const item = {
        type: "function_call",
        name: "exec_command",
        id: "fc_append",
        call_id: "call_append",
        arguments: JSON.stringify({ cmd: append }),
      };

      const frames = [
        { type: "response.output_item.done", output_index: 0, item },
        {
          type: "response.completed",
          response: {
            id: "resp_append",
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

  return { server, observed };
}

/** All device homes start empty. CLI tools and registry probes can only use the loopback transports. */
function startWorker(gw: TestGateway, worker: { workerId: string; credential: string }, proxy: string) {
  const dir = temp("canopy-limit-worker-");
  const config = join(dir, "worker.json");
  writeFileSync(
    config,
    JSON.stringify({
      gateway_url: gw.grpcUrl,
      worker_id: worker.workerId,
      credential: worker.credential,
      data_dir: join(dir, "data"),
    }),
    { mode: 0o600 },
  );

  return Bun.spawn([process.execPath, join(import.meta.dir, "../../apps/worker/src/main.ts"), "--config", config], {
    cwd: dir,
    env: {
      HOME: dir,
      PATH: process.env["PATH"],
      VOLTA_HOME: process.env["VOLTA_HOME"],
      TMPDIR: dir,
      HTTP_PROXY: proxy,
      HTTPS_PROXY: proxy,
      ALL_PROXY: proxy,
      NO_PROXY: "127.0.0.1,localhost,::1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      DISABLE_AUTOUPDATER: "1",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
}

async function finishedTurn(gw: TestGateway, threadId: string, id: string) {
  let finished: ui.Turn | undefined;

  const terminal = (turn: ui.Turn) =>
    turn.id === id && ["failed", "completed", "interrupted", "cancelled"].includes(turn.status);

  await watchUntil(
    gw.api,
    threadId,
    () => Boolean(finished),
    ({ change }) => {
      if (change.case === "snapshot") finished = change.value.turns.find(terminal);

      if (change.case === "turn" && terminal(change.value)) finished = change.value;
    },
    45_000,
  );

  if (!finished) throw new Error("Expected a terminal turn");

  return finished;
}

const claudeInput = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      messages: Schema.Array(
        Schema.Struct({
          role: Schema.String,
          content: Schema.Union([
            Schema.String,
            Schema.Array(
              Schema.Struct({
                type: Schema.String,
                text: Schema.optionalKey(Schema.String),
                content: Schema.optionalKey(Schema.Json),
                is_error: Schema.optionalKey(Schema.Boolean),
              }),
            ),
          ]),
        }),
      ),
    }),
  ),
);

const historyEntry = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      turn_id: Schema.String,
      role: Schema.String,
      kind: Schema.String,
      status: Schema.String,
      text: Schema.String,
    }),
  ),
);

function checkClaude(requests: string[], cwd: string, receipt: string, turnId: string) {
  const inputs = requests.map((request) => {
    const content = claudeInput(request).messages.findLast((m) => m.role === "user")?.content;

    return !content || Predicate.isString(content) ? [] : content;
  });

  const first = inputs.find((content) => content.some((block) => block.text?.includes(prompt)));

  if (!first) throw new Error("Claude did not receive the interrupted request in its history");
  const history = first.find((block) => block.text?.includes(prompt))?.text ?? "";

  const entries = history
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => historyEntry(line))
    .filter((e) => e.turn_id === turnId);

  expect(entries.filter((entry) => entry.role === "user" && entry.text === prompt)).toHaveLength(1);
  const command = entries.find((entry) => entry.role === "tool" && entry.text.includes(append));
  expect(command?.status).toBe("completed");
  expect(command?.text.includes(receipt)).toBe(true);
  expect(entries.find((entry) => entry.kind === "turn")?.status).toBe("failed");
  const instruction = first.find((block) => block.text?.includes("Continue the interrupted task"))?.text ?? "";
  expect(instruction).toMatch(/check.*before repeating/i);
  expect(instruction.includes(prompt)).toBe(false);
  expect(first.filter((block) => block.text?.includes(prompt)).length).toBe(1);

  // Check only the new tool result. The quoted source history also contains the receipt.
  const read = inputs.flatMap((content) =>
    content
      .filter((block) => block.type === "tool_result" && !block.is_error)
      .map((block) => JSON.stringify(block.content)),
  );

  expect(read.some((result) => result?.includes(cwd) && result.includes(receipt))).toBe(true);
}

test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" ||
    !dockerAvailable ||
    !Bun.which("codex") ||
    !Bun.which("claude") ||
    process.platform === "win32",
)(
  "Continue with Claude after a Codex HTTP 429 preserves the executed command and its receipt",
  async () => {
    const receipt = `receipt-${crypto.randomUUID()}`;
    const source = exhaustedCodex(receipt);
    const target = projectSecretModel();
    const latest = new URL("latest", source.server.url).href;
    const cwd = realpathSync(temp("canopy-limit-workspace-"));
    let gw: TestGateway | undefined;
    let child: ReturnType<typeof startWorker> | undefined;

    try {
      gw = await startTestGateway({
        cliLatest: {
          sources: { claude: latest, codex: latest, grok: latest, antigravity: latest },
          allowHttpForTests: true,
        },
      });
      const worker = await gw.addWorker("Local CLI switch");
      await useLiveProxy(gw, worker.workerId, { url: source.server.url.href, key: "fixture", allowedRoots: [cwd] });
      await gw.api.saveProviderInstance({
        harness: Provider.CLAUDE,
        id: profile,
        kind: ProviderProfileKind.CLIPROXYAPI,
        label: "Claude fixture",
        baseUrl: target.url.href,
        apiKey: "fixture",
        workerIds: [worker.workerId],
      });
      child = startWorker(gw, worker, target.url.origin);
      await liveProxyReady(gw, worker.workerId);
      const { project } = await gw.api.createProject({ name: "Receipt test" });

      const { workspace } = await gw.api.createWorkspace({
        projectId: project!.id,
        workerId: worker.workerId,
        rootPath: cwd,
      });

      const { thread } = await gw.api.createThread({
        projectId: project!.id,
        workspaceId: workspace!.id,
        title: "Record a receipt",
        provider: Provider.CODEX,
        providerProfileId: profile,
        model: codexModel,
        permissionMode: PermissionMode.FULL_ACCESS,
      });

      const threadId = thread!.id;

      const ready = await eventually(
        () => gw!.api.getThread({ threadId }),
        (response) => response.thread?.status === "idle" && !!response.thread.providerThreadId,
        20_000,
      );

      expect(ready.thread).toMatchObject({ cwd, status: "idle", canSwitchProvider: true });
      const ledger = join(cwd, "ledger.txt");
      writeFileSync(join(cwd, "pending-receipt.txt"), receipt + "\n");
      const sent = await gw.api.sendMessage({ threadId, text: prompt, clientRequestId: crypto.randomUUID() });
      const failed = await finishedTurn(gw, threadId, sent.turn!.id);
      expect([failed.status, failed.errorClass]).toEqual(["failed", "usage_limit"]);
      expect(source.observed.rejectedWithReceipt).toBe(true);
      expect(readFileSync(ledger, "utf8")).toBe(receipt + "\n");

      const before = source.observed.requests;
      const current = (await gw.api.getThread({ threadId })).thread!;
      target.steps.push({
        name: "Bash",
        args: { command: "pwd -P && cat ledger.txt", description: "Verify the receipt" },
      });

      const next = await gw.api.switchThreadProvider({
        message: { threadId, clientRequestId: crypto.randomUUID() },
        continueTurnId: failed.id,
        provider: Provider.CLAUDE,
        providerProfileId: profile,
        expectedProvider: current.provider,
        expectedProviderProfileId: current.providerProfileId,
        expectedProviderThreadId: current.providerThreadId,
        expectedProviderBindingId: current.providerBindingId,
      });

      const completed = await finishedTurn(gw, threadId, next.turn!.id);
      expect(completed.status).toBe("completed");
      checkClaude(target.requests, cwd, receipt, failed.id);
      expect((await gw.api.getThread({ threadId })).thread).toMatchObject({
        id: threadId,
        workerId: worker.workerId,
        cwd,
        provider: Provider.CLAUDE,
        providerProfileId: profile,
      });
      expect(source.observed.requests).toBe(before);
      expect(readFileSync(ledger, "utf8")).toBe(receipt + "\n");
    } finally {
      child?.kill("SIGTERM");
      await child?.exited;
      await gw?.close();
      await source.server.stop(true);
      await target.close();
    }
  },
  120_000,
);
