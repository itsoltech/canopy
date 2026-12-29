import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain/json";
import { createCreativeEditPost } from "../src/lib/server/creative-edit.ts";

const threadId = "12345678-1234-4123-8123-123456789abc";
const path = "./out/main.creative.json";
const revision = "a".repeat(32);
const rootIdentity = "b".repeat(64);
const job = { kind: "job", id: "render-1", state: "rendering", changed: false };

function post(body: JsonObject, headers: Record<string, string> = {}, id = threadId) {
  const url = new URL(`https://canopy.example/api/threads/${id}/files/creative-edit`);

  const request = new Request(url, {
    method: "POST",
    headers: { origin: url.origin, "content-type": "application/json", "x-requested-with": "canopy", ...headers },
    body: JSON.stringify(body),
  });

  return { params: { threadId: id }, url, request };
}

test("Creative starts project code only from a same-origin, trusted request scoped to the URL thread", async () => {
  const recipe = { entry: "./src/index.ts", scale: 1 };
  const action = { kind: "start", revision, rootIdentity, recipe, trusted: true };
  const input = { path, action };
  const calls: string[] = [];

  const handle = createCreativeEditPost(async (request) => {
    calls.push(request.threadId ?? "");

    return create(ui.CreativeEditResponseSchema, { resultJson: JSON.stringify(job) });
  });

  await expect(handle(post(input, { origin: "https://other.example" }))).rejects.toMatchObject({ status: 403 });
  await expect(handle(post(input, { "x-requested-with": "" }))).rejects.toMatchObject({ status: 403 });
  await expect(handle(post(input, { "content-type": "text/plain" }))).rejects.toMatchObject({ status: 415 });
  await expect(handle(post(input, {}, `${threadId}~0123456789abcdef`))).rejects.toMatchObject({ status: 409 });

  for (const body of [
    { ...input, threadId: "another-thread" },
    { ...input, path: "./../main.creative.json" },
    { ...input, path: "main.creative.json" },
    { ...input, path: "./src/index.ts" },
    { path, action: { ...action, trusted: false } },
    { path, action: { ...action, recipe: { ...recipe, entry: "./../index.ts" } } },
  ]) {
    await expect(handle(post(body))).rejects.toMatchObject({ status: 400 });
  }

  expect(calls).toEqual([]);
  const response = await handle(post(input));
  expect(calls).toEqual([threadId]);
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("Creative never returns source details or job state for a different request", async () => {
  const inspection = { kind: "inspection", revision, rootIdentity, targets: [] };

  const handle = createCreativeEditPost(async () =>
    create(ui.CreativeEditResponseSchema, { resultJson: JSON.stringify(inspection) }),
  );

  const read = { kind: "inspect", revision, row: 0 };

  await expect(handle(post({ path, action: { ...read, revision: "c".repeat(32) } }))).rejects.toMatchObject({
    status: 502,
  });
  await expect(handle(post({ path, action: { kind: "status", id: job.id } }))).rejects.toMatchObject({ status: 502 });

  const status = createCreativeEditPost(async () =>
    create(ui.CreativeEditResponseSchema, { resultJson: JSON.stringify(job) }),
  );

  await expect(status(post({ path, action: { kind: "status", id: "render-2" } }))).rejects.toMatchObject({
    status: 502,
  });
  const accepted = await handle(post({ path, action: read }));
  expect(await accepted.json()).toEqual(inspection);
});
