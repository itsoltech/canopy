import { expect, test } from "bun:test";

test.each(["cached", "oversized"])("BFF releases %s responses while the session stays open", async (path) => {
  const child = Bun.spawn([process.execPath, "tests/integration/support/bff-read-memory.ts", path], {
    stderr: "pipe",
  });

  const [exit, errors] = await Promise.all([child.exited, new Response(child.stderr).text()]);

  expect(exit, errors).toBe(0);
});
