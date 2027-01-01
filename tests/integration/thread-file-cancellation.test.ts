import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import { Provider } from "@canopy/contracts";
import {
  THREAD_FILES_CAPABILITY,
  THREAD_FILE_DOWNLOAD_CAPABILITY,
  THREAD_FILE_PREVIEW_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually } from "./support/gateway.ts";

test("stalled ranges leave SQLite writable and cancellation releases the worker queries before replies", async () => {
  const capabilities = [THREAD_FILES_CAPABILITY, THREAD_FILE_PREVIEW_CAPABILITY, THREAD_FILE_DOWNLOAD_CAPABILITY];
  const gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities } } });
  const abort = new AbortController();
  const late: Array<() => void> = [];
  const reads: Promise<void>[] = [];

  try {
    const { api, workerId } = gw;
    const projectId = (await api.createProject({ name: "Downloads" })).project!.id;
    const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;
    const threadId = (await api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;
    const connection = gw.core.link.connections.get(workerId)!;

    gw.worker.handlers.set("readFile", (_, reply) => {
      late.push(() => reply(true));
    });

    for (const offset of [1n, 2n, 3n, 4n]) {
      const request = {
        threadId,
        path: "/repo/report.zip",
        downloadRange: { offset, expectedRevision: "a".repeat(64), maxBytes: 1 },
      };

      reads.push(
        api.readThreadFile(request, { signal: abort.signal }).then(
          () => {
            throw new Error("A cancelled range returned data");
          },
          (cause) => {
            expect(cause).toMatchObject({ code: Code.Canceled });
          },
        ),
      );
    }

    expect(
      await eventually(
        async () => late.length,
        (count) => count === reads.length,
      ),
    ).toBe(reads.length);
    expect(connection.idle).toBe(false);
    const saved = await api.createProject({ name: "While downloading" }, { timeoutMs: 3000 });
    expect(saved.project?.name).toBe("While downloading");

    abort.abort();
    await Promise.all(reads);
    expect(await eventually(async () => connection.idle, Boolean)).toBe(true);
    expect(connection.isOpen).toBe(true);
  } finally {
    abort.abort();
    await Promise.allSettled(reads);

    for (const reply of late) reply();
    await gw.close();
  }
}, 20_000);
