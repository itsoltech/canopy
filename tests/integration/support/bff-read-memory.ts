import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { BffReads } from "../../../apps/web/src/lib/server/bff-reads.ts";

const uncached = process.argv.includes("oversized");
const reads = new BffReads();
const key = "ListThreadPullRequests:thread";
const schema = github.ThreadPullRequestsResponseSchema;
const bytes = new Uint8Array(64 * 1024);
let fetches = 0;
let projections = 0;

reads.listen((frame) => {
  if ("value" in frame) projections++;
});

if (uncached) {
  // Keep the key on the on-demand path after one response exceeds the projection byte budget.
  await reads.read(key, schema, async () => create(schema, { detail: "x".repeat(8 * 1024 * 1024) }));
}

async function batch(size: number) {
  for (let index = 0; index < size; index++) {
    await reads.read(
      key,
      schema,
      async () => {
        fetches++;
        bytes[0] = fetches % 256;
        bytes[1] = Math.floor(fetches / 256);

        return create(schema, { detail: bytes.toBase64() });
      },
      -1,
    );
  }

  await Bun.sleep(0);
  Bun.gc(true);
  await Bun.sleep(0);
  Bun.gc(true);

  return process.memoryUsage().heapUsed;
}

try {
  const baseline = await batch(100);
  const later = await batch(400);
  const growth = later - baseline;

  assert.equal(fetches, 500);
  assert.equal(projections, uncached ? 0 : fetches);
  assert.ok(growth <= 4 * 1024 * 1024, `Retained ${growth} additional bytes with the BFF session still open`);

  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();

  const pending = reads.read(
    key,
    schema,
    async () => {
      started.resolve();
      await gate.promise;

      return create(schema, { detail: "late response" });
    },
    -1,
  );

  try {
    await started.promise;
    reads.close();

    const outcome = await Promise.race([pending, Bun.sleep(0).then(() => "still pending")]).catch(
      (error: Error) => error.message,
    );

    assert.equal(outcome, "The session ended");
  } finally {
    if (uncached) gate.reject(new Error("late fetch rejection"));
    else gate.resolve();

    await pending.catch(() => {});
    await Bun.sleep(0);
  }
} finally {
  reads.close();
}
