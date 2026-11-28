import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { PermissionMode, Provider, ProviderProfileKind } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { journalHello, openGatewayLink } from "@canopy/worker/gateway-link";
import { Journal } from "@canopy/worker/journal";
import { serveLink, WorkerHost } from "@canopy/worker/runtime";
import { ManagedRuntime } from "effect";
import { workerCapabilities } from "../../apps/worker/src/capabilities.ts";
import { eventually, startTestGateway, watchUntil, type TestGateway } from "./support/gateway.ts";
import { liveProxyReady, useLiveProxy } from "./support/live.ts";

const proxyUrl = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const keyFile = process.env["CANOPY_LIVE_PROXY_KEY_FILE"];
const proxyKey = keyFile ? (await Bun.file(keyFile).text()).trim() : process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];
const codexModel = process.env["CANOPY_LIVE_CODEX_MODEL"] ?? "gpt-6.2-sol";
const claudeModel = process.env["CANOPY_LIVE_CLAUDE_MODEL"] ?? "claude-haiku-5-5";
const grokModel = process.env["CANOPY_LIVE_GROK_MODEL"];

const models = new Map([
  [Provider.CODEX, codexModel],
  [Provider.CLAUDE, claudeModel],
  [Provider.GROK, grokModel ?? ""],
]);

const completed = new Set(["completed", "interrupted", "failed", "cancelled"]);

async function finishedAnswer(gw: TestGateway, threadId: string, turnId: string) {
  const updates = await watchUntil(
    gw.api,
    threadId,
    (page) =>
      page.some(({ change }) =>
        change.case === "snapshot"
          ? change.value.turns.some((turn) => turn.id === turnId && completed.has(turn.status))
          : change.case === "turn" && change.value.id === turnId && completed.has(change.value.status),
      ),
    undefined,
    180_000,
  );

  expect(updates.length).toBeGreaterThan(0);
  const [first] = await watchUntil(gw.api, threadId, (page) => page.length > 0);

  if (first?.change.case !== "snapshot") throw new Error("Expected a thread snapshot after completion");
  const snapshot = first.change.value;
  const turn = snapshot.turns.find((t) => t.id === turnId);
  expect(turn?.status).toBe("completed");

  return snapshot.items
    .filter((row) => row.turnId === turnId)
    .flatMap(({ item }) => (item?.content.case === "agentMessage" ? [item.content.value.text] : []))
    .join("\n");
}

async function askNewProvider(gw: TestGateway, threadId: string, provider: Provider, profileId: string, text: string) {
  const source = (await gw.api.getThread({ threadId })).thread;

  if (!source?.canSwitchProvider) throw new Error("Gateway did not advertise provider switching");

  const next = await gw.api.switchThreadProvider({
    message: {
      threadId,
      text,
      model: models.get(provider) ?? "",
      clientRequestId: crypto.randomUUID(),
    },
    provider,
    providerProfileId: profileId,
    expectedProvider: source.provider,
    expectedProviderProfileId: source.providerProfileId,
    expectedProviderThreadId: source.providerThreadId,
    expectedProviderBindingId: source.providerBindingId,
  });

  if (!next.turn) throw new Error("Gateway did not return the switch turn");
  const answer = await finishedAnswer(gw, threadId, next.turn.id);
  const current = (await gw.api.getThread({ threadId })).thread;
  expect([current?.provider, current?.providerProfileId, current?.cwd]).toEqual([provider, profileId, source.cwd]);

  return answer;
}

async function exerciseSwitches(gw: TestGateway, projectId: string, workspaceId: string) {
  const original = `project-${crypto.randomUUID().slice(0, 8)}`;
  const correction = `release-${crypto.randomUUID().slice(0, 8)}`;

  const { thread } = await gw.api.createThread({
    projectId,
    workspaceId,
    title: "Switching test",
    provider: Provider.CODEX,
    providerProfileId: "cliproxyapi",
    model: codexModel,
    permissionMode: PermissionMode.READ_ONLY,
    clientRequestId: crypto.randomUUID(),
  });

  if (!thread) throw new Error("Expected a new test thread");

  const { turn } = await gw.api.sendMessage({
    threadId: thread.id,
    clientRequestId: crypto.randomUUID(),
    text: `Our project label is ${original}. Remember it in this conversation only. Reply OK. Do not use tools.`,
  });

  if (!turn) throw new Error("Expected a first turn");
  await finishedAnswer(gw, thread.id, turn.id);

  const recalled = await askNewProvider(
    gw,
    thread.id,
    Provider.CODEX,
    "switch-second",
    "Reply only with the project label. Do not use tools.",
  );

  expect(recalled).toContain(original);

  const next = await askNewProvider(
    gw,
    thread.id,
    Provider.CLAUDE,
    "cliproxyapi",
    `Our release label is ${correction}. Reply only with the original project label. Do not use tools.`,
  );

  expect(next).toContain(original);

  const back = await askNewProvider(
    gw,
    thread.id,
    Provider.CODEX,
    "switch-second",
    "Reply with both agreed labels, project and release. Do not use tools.",
  );

  expect(back).toContain(original);
  expect(back).toContain(correction);

  if (grokModel) {
    for (const profile of ["cliproxyapi", "switch-second"]) {
      const answer = await askNewProvider(
        gw,
        thread.id,
        Provider.GROK,
        profile,
        "Reply with the two agreed labels, project and release. Do not use tools.",
      );

      expect(answer).toContain(original);
      expect(answer).toContain(correction);
    }
  }
}

describe.skipIf(process.env["CANOPY_LIVE"] !== "1" || !dockerAvailable || !proxyUrl || !proxyKey)(
  "real CLIProxyAPI provider switching",
  () => {
    const temp = tempDirs();
    test("another Codex profile, Claude, then the original Codex session all see the agreed facts", async () => {
      const gw = await startTestGateway();
      const repo = temp("canopy-switch-live-workspace-");
      const data = temp("canopy-switch-live-worker-");
      const runtime = ManagedRuntime.make(Journal.layer(join(data, "journal.db")));
      const host = new WorkerHost({ runtime, dataDir: join(data, "worker"), clientVersion: "test" });
      let link: Awaited<ReturnType<typeof openGatewayLink>> | undefined;
      let serving: ReturnType<typeof serveLink> | undefined;

      try {
        if (!proxyUrl || !proxyKey) throw new Error("The live test needs a proxy connection");

        const worker = await gw.runtime.runPromise(
          GatewayStore.use((s) => s.addWorker({ ownerUserId: gw.userId, name: "Live switch" })),
        );

        const harnesses = [Provider.CODEX, Provider.CLAUDE, ...(grokModel ? [Provider.GROK] : [])];
        await useLiveProxy(gw, worker.workerId, { url: proxyUrl, key: proxyKey, allowedRoots: [repo], harnesses });

        for (const harness of harnesses.filter((harness) => harness !== Provider.CLAUDE)) {
          await gw.api.saveProviderInstance({
            harness,
            id: "switch-second",
            create: true,
            label: "Second account",
            kind: ProviderProfileKind.CLIPROXYAPI,
            baseUrl: proxyUrl,
            apiKey: proxyKey,
            workerIds: [worker.workerId],
          });
        }

        link = await openGatewayLink({
          baseUrl: gw.grpcUrl,
          credential: worker.credential,
          hello: {
            workerId: worker.workerId,
            capabilities: workerCapabilities({ localWorker: false, fullAccess: false }),
            ...(await runtime.runPromise(journalHello())),
          },
        });
        serving = serveLink(link, host, runtime);
        await liveProxyReady(gw, worker.workerId, harnesses);

        const profile = await eventually(
          async () =>
            (await gw.api.getOverview({})).workers
              .find((w) => w.id === worker.workerId)
              ?.providerInstances.find((i) => i.id === "switch-second"),
          (instance) => instance?.available === true,
          60_000,
        );

        expect(profile?.available).toBe(true);
        const { project } = await gw.api.createProject({ name: "Live provider switch" });

        if (!project) throw new Error("Expected a test project");

        const { workspace } = await gw.api.createWorkspace({
          projectId: project.id,
          workerId: worker.workerId,
          rootPath: repo,
        });

        if (!workspace) throw new Error("Expected a test workspace");
        await exerciseSwitches(gw, project.id, workspace.id);
      } finally {
        link?.close();

        try {
          await serving;
        } finally {
          await host.close();
          await runtime.dispose();
          await gw.close();
        }
      }
    }, 600_000);
  },
);
