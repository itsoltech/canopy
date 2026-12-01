import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Code, ConnectError } from "@connectrpc/connect";
import { Provider, TurnOutcome, type ui } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { journalHello, openGatewayLink } from "@canopy/worker/gateway-link";
import { Journal } from "@canopy/worker/journal";
import { WorkerHost, serveLink } from "@canopy/worker/runtime";
import { ManagedRuntime, Result } from "effect";
import { SqlClient } from "effect/sql";
import { loadLocalConfig } from "../../../apps/worker/src/config/local.ts";
import { enrollWorker } from "../../../apps/worker/src/enroll.ts";
import { eventually, watchUntil, type TestGateway } from "./gateway.ts";

async function connectWorker(gw: Pick<TestGateway, "grpcUrl">, directory: string, id: string, credential: string) {
  const home = join(directory, "codex");
  const data = join(directory, "worker-data");
  mkdirSync(join(home, "sessions"), { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(home, "auth.json"), JSON.stringify({ tokens: { access_token: "fixture" } }));
  const runtime = ManagedRuntime.make(Journal.layer(join(data, "journal.db")));

  const host = new WorkerHost({
    runtime,
    dataDir: data,
    clientVersion: "test",
    deviceHomes: { codex: home, claude: join(directory, "claude") },
  });

  try {
    const link = await openGatewayLink({
      baseUrl: gw.grpcUrl,
      credential,
      hello: {
        workerId: id,
        capabilities: ["bot_harness_v1", "bot_conversations_v1", "bot_web_v1", "bot_workspace_v1"],
        host: { os: process.platform },
        attachmentsRoot: host.attachmentsRoot,
        homeDirectory: directory,
        ...(await runtime.runPromise(journalHello())),
      },
    });

    let closing = false;

    const serving = serveLink(link, host, runtime).then(
      () => undefined,
      (cause: unknown) => {
        if (closing && ConnectError.from(cause).code === Code.Unavailable) return;

        return ConnectError.from(cause);
      },
    );

    return {
      link,
      runtime,
      host,
      close: async () => {
        closing = true;
        link.close();

        try {
          await host.close();
          const error = await serving;

          if (error) throw error;
        } finally {
          await runtime.dispose();
        }
      },
    };
  } catch (error) {
    await host.close();
    await runtime.dispose();
    throw error;
  }
}

export async function writeWorkerHistory(
  gw: Pick<TestGateway, "api" | "runtime" | "userId" | "grpcUrl">,
  directory: string,
) {
  const invite = await gw.api.createWorkerEnrollment({ name: "SQLite worker" });

  const configPath = join(directory, "worker.json");

  const config = await enrollWorker({
    gateway: gw.grpcUrl,
    token: invite.token,
    configPath,
    dataDir: join(directory, "worker-data"),
  });

  const id = config.worker_id;

  const version = await gw.runtime.runPromise(
    GatewayStore.use((s) =>
      s.setWorkerConfig(
        id,
        { codex: { enabled: true, executablePath: join(import.meta.dir, "../fixtures", "instance-codex.ts") } },
        gw.userId,
      ),
    ),
  );

  const worker = await connectWorker(gw, directory, id, config.credential);

  try {
    const applied = await eventually(
      () => gw.api.getOverview({}),
      (r) => r.workers.some((w) => w.id === id && w.online && w.appliedVersion === version),
    );

    expect(applied.workers.find((w) => w.id === id)).toMatchObject({ online: true, appliedVersion: version });
    const project = (await gw.api.createProject({ name: "SQLite workspace" })).project!;
    const cwd = join(directory, "repo");
    mkdirSync(cwd);

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id.toUpperCase(), workerId: id.toUpperCase(), rootPath: cwd })
    ).workspace!;

    const thread = (
      await gw.api.createThread({
        projectId: project.id.toUpperCase(),
        workspaceId: workspace.id.toUpperCase(),
        title: "Durable reply",
        provider: Provider.CODEX,
        clientRequestId: "sqlite-thread",
      })
    ).thread!;

    const { turn } = await gw.api.sendMessage({
      threadId: thread.id,
      text: "REPORT_THREAD_CWD",
      clientRequestId: "sqlite-message",
    });

    const finished = await eventually(
      () => gw.api.getThread({ threadId: thread.id }),
      (r) => r.thread?.lastTurnStatus === "completed",
    );

    expect(finished.thread?.lastTurnStatus).toBe("completed");
    const cursor = await worker.runtime.runPromise(Journal.use((j) => j.sourceJournalSeq(thread.id)));
    expect(cursor).toBeGreaterThan(0n);
    expect(
      await eventually(
        () => worker.runtime.runPromise(Journal.use((j) => j.sourceAcknowledged(thread.id, cursor))),
        Boolean,
      ),
    ).toBe(true);

    const persisted = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ status: string; acked: string }>`
      SELECT c.status,CAST(j.acked_seq AS TEXT) AS acked FROM worker_commands c JOIN worker_journal_cursors j
      ON j.thread_id=c.thread_id AND j.worker_id=c.worker_id WHERE c.turn_id=${turn!.id} AND c.kind='startTurn'`,
      ),
    );

    expect(persisted).toEqual([{ status: "completed", acked: String(cursor) }]);

    return { workerId: id, configPath, threadId: thread.id, turnId: turn!.id, cursor, cwd };
  } finally {
    await worker.close();
  }
}

export async function connectStoredWorker(gw: Pick<TestGateway, "grpcUrl">, directory: string, configPath: string) {
  const restored = await loadLocalConfig(configPath, process.platform);

  if (Result.isFailure(restored)) throw new Error(restored.failure);

  return connectWorker(gw, directory, restored.success.worker_id, restored.success.credential);
}

export async function resumeWorkerHistory(
  gw: Pick<TestGateway, "api" | "grpcUrl">,
  directory: string,
  state: Awaited<ReturnType<typeof writeWorkerHistory>>,
  whileConnected?: (host: WorkerHost) => Promise<void>,
) {
  const { configPath, threadId, turnId, cursor, cwd } = state;
  const worker = await connectStoredWorker(gw, directory, configPath);

  try {
    if (whileConnected) await whileConnected(worker.host);
    expect(worker.link.welcome.persisted.find((p) => p.threadId === threadId)?.lastSeq).toBe(cursor);
    const updates = await watchUntil(gw.api, threadId, (rows) => rows.some((r) => r.change.case === "snapshot"));
    const snapshot = updates.flatMap((r) => (r.change.case === "snapshot" ? [r.change.value] : []))[0]!;
    expect(snapshot.turns.map((t) => [t.id, t.status])).toEqual([[turnId, "completed"]]);
    expect(
      snapshot.items.flatMap((i) => (i.item?.content.case === "agentMessage" ? [i.item.content.value.text] : [])),
    ).toEqual([expect.stringContaining(JSON.stringify(cwd))]);

    const replay = await gw.api.sendMessage({
      threadId,
      text: "REPORT_THREAD_CWD",
      clientRequestId: "sqlite-message",
    });

    expect(replay.turn?.id).toBe(turnId);

    const next = await gw.api.sendMessage({
      threadId,
      text: "REPORT_THREAD_CWD",
      clientRequestId: "sqlite-next",
    });

    expect(next.turn?.id).toBeTruthy();
    expect(next.turn?.id).not.toBe(turnId);

    const completed = (rows: ui.ThreadUpdate[]) =>
      rows.some((r) => {
        if (r.change.case === "snapshot")
          return r.change.value.turns.some((t) => t.id === next.turn?.id && t.status === "completed");
        const event = r.change.case === "event" && r.change.value.event;

        return (
          !!event &&
          event.turnId === next.turn?.id &&
          event.body.case === "turnFinished" &&
          event.body.value.outcome === TurnOutcome.COMPLETED
        );
      });

    expect(completed(await watchUntil(gw.api, threadId, completed))).toBe(true);
    expect(await worker.runtime.runPromise(Journal.use((j) => j.sourceJournalSeq(threadId)))).toBeGreaterThan(cursor);
  } finally {
    await worker.close();
  }
}
