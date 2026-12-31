import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Provider, ui } from "@canopy/contracts";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import {
  qualifyId,
  REMOTE_THREADS,
  THREAD_MIRROR,
  THREAD_MIRROR_DELTA,
  THREAD_WATCH_LIVENESS,
} from "@canopy/domain/computers";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { ComputerStore } from "../../../apps/gateway/src/computers/store.ts";
import { linkedComputers } from "./computers.ts";
import { openScriptedSqliteTestGateway } from "./gateway-sqlite.ts";
import { eventually, startTestGateway, type ScriptedTestGateway, type TestGateway } from "./gateway.ts";

export async function scenarioComputer(
  legacy = false,
  watchProbeMs?: number,
  database: "sqlite" | "postgres" = "sqlite",
) {
  const options = { role: "desktop", ...(watchProbeMs !== undefined && { watchProbeMs }) } as const;
  const directory = database === "sqlite" ? await mkdtemp(join(tmpdir(), "canopy-sync-scenario-")) : undefined;
  const sqliteFile = directory ? join(directory, "gateway.sqlite") : undefined;

  let pgGateway: TestGateway | undefined;

  async function open(previous?: ScriptedTestGateway): Promise<ScriptedTestGateway> {
    if (sqliteFile) {
      await previous?.close();

      return openScriptedSqliteTestGateway(sqliteFile, previous?.secretsKey ?? randomBytes(32), options, previous);
    }

    if (!pgGateway) {
      pgGateway = await startTestGateway(options);

      return pgGateway;
    }

    const { pg, secretsKey, workerId, workerCredential } = pgGateway;
    await pgGateway.close(true);
    pgGateway = await startTestGateway({ ...options, storage: { pg, secretsKey, workerId, workerCredential } });

    return pgGateway;
  }

  let gateway: ScriptedTestGateway;

  try {
    gateway = await open();
  } catch (error) {
    if (directory) await rm(directory, { recursive: true, force: true });
    throw error;
  }

  const makeLinks = () =>
    linkedComputers({
      core: gateway.core,
      store: new ComputerStore(gateway.runtime, gateway.userId, gateway.secretsKey),
      host: "127.0.0.1",
      ...(legacy && {
        capabilities: ["presence", "unlink", REMOTE_THREADS, THREAD_MIRROR, THREAD_MIRROR_DELTA, THREAD_WATCH_LIVENESS],
      }),
      serve: remoteServe(uiHandlers(gateway.core)),
    });

  let links = makeLinks();

  const attach = async () => {
    gateway.core.computers = links;
    gateway.core.network = links.options.network;
    await links.start();
  };

  try {
    await attach();
    const project = (await gateway.api.createProject({ name: "Sync scenario" })).project!.id;

    const workspace = (
      await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/sync" })
    ).workspace!.id;

    const threads: string[] = [];

    for (let i = 0; i < 3; i++) {
      threads.push(
        (
          await gateway.api.createThread({
            projectId: project,
            workspaceId: workspace,
            provider: Provider.CODEX,
            title: `Scenario ${i}`,
            clientRequestId: crypto.randomUUID(),
          })
        ).thread!.id,
      );
    }

    return {
      get gateway() {
        return gateway;
      },
      get links() {
        return links;
      },
      threads,
      restart: async () => {
        await links.close();
        gateway = await open(gateway);
        links = makeLinks();
        // Stay offline until the scenario explicitly starts the new link runtime.
      },
      attach,
      close: async () => {
        try {
          await links.close();
          await gateway.close();
        } finally {
          if (directory) await rm(directory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await links.close();
    await gateway.close();

    if (directory) await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export function scenarioWatch(source: AsyncIterable<ui.ThreadUpdate>) {
  let state: ui.ThreadSnapshot | undefined;
  let failure: unknown;

  const done = (async () => {
    try {
      for await (const update of source) state = applyThreadUpdate(state, update);
    } catch (error) {
      failure = error;
    }
  })();

  return {
    done,
    get state() {
      return state;
    },
    get failure() {
      return failure;
    },
    async until(title: string) {
      const result = await eventually(
        async () => state?.thread?.title,
        (value) => value === title,
        15_000,
      );

      if (result !== title) throw new Error("Scenario watch did not converge");
    },
  };
}

export async function scenarioMirror(
  computer: Awaited<ReturnType<typeof scenarioComputer>>,
  node: string,
  thread: string,
  title: string,
) {
  const result = await eventually(
    async () => (await computer.links.mirror.snapshot(node, thread))?.thread?.title,
    (value) => value === title,
    20_000,
  );

  if (result !== title) throw new Error("Scenario mirror did not converge");
}

export const remoteThread = (gateway: ScriptedTestGateway, node: string, id: string, signal: AbortSignal) =>
  gateway.api.watchThread({ threadId: qualifyId(id, node), incremental: true }, { signal });
