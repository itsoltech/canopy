import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { nodeRef } from "@canopy/domain/computers";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { linkedProjectFixture } from "./support/linked-projects.ts";
import { eventually } from "./support/gateway.ts";
import { pauseChecks } from "./support/message-admission.ts";

test("slow linked sends leave both computers writable during attachment checks", async () => {
  const directory = mkdtempSync(join(tmpdir(), "canopy-admission-linked-"));
  let fixture: Awaited<ReturnType<typeof linkedProjectFixture>> | undefined;

  try {
    fixture = await linkedProjectFixture(directory);
    const { a, b, lb } = fixture;
    const node = nodeRef(lb.hello().nodeId);

    const thread = (
      await b.gw.api.createThread({ projectId: b.project.id, workspaceId: b.workspace.id, provider: Provider.CODEX })
    ).thread!;

    const originThread = (
      await a.gw.api.createThread({ projectId: a.project.id, workspaceId: a.workspace.id, provider: Provider.CODEX })
    ).thread!;

    const threadId = `${thread.id}~${node}`;
    // This fixture's worker reports no attachments root; the files only serve as the pause point.
    await b.gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE workers
          SET capabilities=json_set(coalesce(capabilities,'{}'), '$.attachmentsRoot', '/worker-data/attachments')
          WHERE id=${b.workerId}`;
      }),
    );

    // Files already on the home computer: the sender forwards them as they are.
    const files = await Promise.all(
      Array.from({ length: 4 }, async (_, i) => {
        const data = new TextEncoder().encode(`notes ${i}`);

        return `${(await b.gw.api.uploadAttachment({ name: `notes-${i}.txt`, data })).attachment!.id}~${node}`;
      }),
    );

    const checks = pauseChecks(b.gw.core);

    const sends = files.map((file, i) =>
      a.gw.api.sendMessage({
        threadId,
        text: `Slow linked send ${i}`,
        attachmentIds: [file],
        clientRequestId: crypto.randomUUID(),
      }),
    );

    const settled = Promise.allSettled(sends);

    try {
      expect(
        await eventually(
          async () => checks.waiting(),
          (n) => n === files.length,
        ),
      ).toBe(files.length);

      const local = await a.gw.api.updateThread(
        { threadId: originThread.id, title: "Renamed on the origin" },
        { timeoutMs: 2000 },
      );

      expect(local.thread?.title).toBe("Renamed on the origin");

      const linked = await a.gw.api.updateThread({ threadId, title: "Renamed on the home" }, { timeoutMs: 2000 });
      expect(linked.thread?.title).toBe("Renamed on the home");
    } finally {
      checks.release();
      await settled;
    }

    const sent = await Promise.all(sends);
    expect(new Set(sent.map((r) => r.turn?.id)).size).toBe(files.length);

    const ordinals = await b.gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{ ordinal: number }>`SELECT ordinal FROM turns WHERE thread_id=${thread.id}
            ORDER BY ordinal`;
      }),
    );

    expect(ordinals.map((t) => t.ordinal)).toEqual([1, 2, 3, 4]);
  } finally {
    await fixture?.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 60_000);
