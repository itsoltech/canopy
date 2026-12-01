import { create, type JsonObject } from "@bufbuild/protobuf";
import { computerLink as link, ui } from "@canopy/contracts";
import { moveRowObject } from "./move-records.ts";
import { MAX_FILES, MoveRefused, type Frozen, type ThreadRowJson } from "./move-payload.ts";
import { movedFileColumns, movedFilesSize, readMovedFile, readStoredBlob, type MovedFileRow } from "./move-files.ts";
import type { ComputerStore } from "./store.ts";

/** The full state of a frozen thread family: history, rows, schedules, files and transcript blobs. Never secrets. */
export async function exportThread(
  store: ComputerStore,
  history: (threadId: string) => Promise<ui.ThreadSnapshot>,
  family: string[],
  frozen: Frozen,
  sourceName: string,
) {
  const owner = store.owner;
  const threads: link.MovedThread[] = [];

  for (const id of family) {
    const row = (
      await store.dialectQuery<{ row: ThreadRowJson }>(
        (d) => `SELECT ${moveRowObject(d, "threads", "t")} AS row FROM threads t WHERE id=$1 AND owner_user_id=$2`,
        [id, owner],
        undefined,
        { json: ["row"] },
      )
    )[0]?.row;

    if (!row) throw new Error("thread disappeared during its move");
    const snapshot = await history(id);
    // Secrets stay on this computer; schedules travel as rows; nothing waits for an answer here.
    snapshot.secrets = [];
    snapshot.schedules = [];
    snapshot.interactions = [];

    const schedules = await store.dialectQuery<{ row: JsonObject & { id: string } }>(
      (d) =>
        `SELECT ${moveRowObject(d, "schedules", "s")} AS row FROM schedules s WHERE thread_id = $1 AND status IN ('active','paused')`,
      [id],
      undefined,
      { json: ["row"] },
    );

    const schedulesJson = schedules.map(({ row }) => {
      const before = frozen.schedules?.find((s) => s.id === row.id);

      return JSON.stringify(before ? { ...row, status: before.status, next_run_at: before.next_run_at } : row);
    });

    const visuals = await store.dialectQuery<{ row: JsonObject }>(
      (d) =>
        `SELECT ${moveRowObject(d, "thread_visuals", "v")} AS row FROM thread_visuals v WHERE thread_id = $1 ORDER BY visual_id, version`,
      [id],
      undefined,
      { json: ["row"] },
    );

    threads.push(
      create(link.MovedThreadSchema, {
        history: snapshot,
        rowJson: JSON.stringify(row),
        schedulesJson,
        visualsJson: visuals.map(({ row: visual }) => JSON.stringify(visual)),
      }),
    );
  }

  const files = await store.dialectQuery<MovedFileRow>(
    (d) => `SELECT ${movedFileColumns(d)} FROM attachments a
      JOIN blobs b ON b.sha256 = a.sha256 LEFT JOIN blobs t ON t.sha256 = a.thumb_sha256
     WHERE a.owner_user_id = $2 AND a.thread_id IN (${d.set(1)}) AND b.data IS NOT NULL`,
    [family, owner],
    undefined,
    { json: ["row"] },
  );

  const blobs = await store.dialectQuery<{ sha256: string; mime_type: string; size: number | string }>(
    (d) => `SELECT DISTINCT b.sha256, b.mime_type, octet_length(b.data) AS size FROM thread_blobs tb
    JOIN blobs b ON b.sha256 = tb.sha256 WHERE tb.thread_id IN (${d.set(1)}) AND tb.verified AND b.data IS NOT NULL`,
    [family],
  );

  if (movedFilesSize(files) + blobs.reduce((n, b) => n + Number(b.size), 0) > MAX_FILES)
    throw new MoveRefused("The thread's files are too large to move (over 40 MiB).");
  const moved = create(link.ThreadMoveSchema, { threads, sourceName });

  for (const file of files) moved.files.push(await readMovedFile(store, file));

  for (const b of blobs)
    moved.blobs.push(
      create(link.MovedBlobSchema, {
        sha256: b.sha256,
        mimeType: b.mime_type,
        data: await readStoredBlob(store, b.sha256, Number(b.size)),
      }),
    );

  return moved;
}
