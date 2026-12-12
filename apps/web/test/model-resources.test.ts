import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { MODEL_PREVIEW_BYTES } from "@canopy/domain/thread-files";
import { ModelLimit } from "../src/lib/features/files/model/geometry.ts";
import { resources } from "../src/lib/features/files/model/scene/resources.ts";

test("a model can read only local resources under its resolved workspace directory", async () => {
  const requests: string[] = [];

  const request = async (url: string, init: RequestInit) => {
    requests.push(url);
    expect(init.mode).toBe("same-origin");
    expect(init.redirect).toBe("error");

    return new Response(new Uint8Array([9, 8]), { headers: { "content-length": "2" } });
  };

  const file = { size: 32n, sha256: "", relativePath: "models/toy/scene.gltf" };
  const signal = new AbortController().signal;
  const read = resources({ threadId: "current", path: "scene.gltf" }, file, signal, 32, request);
  const attachment = resources(create(ui.AttachmentSchema, { name: "scene.gltf" }), file, signal, 32, request);

  for (const name of [
    "https://example.invalid/map.png",
    "//example.invalid/map.png",
    "/map.png",
    "../map.png",
    "%2e%2e/map.png",
    "a%2fb.png",
    "..\\map.png",
    "data:image/png;base64,abc",
    ".git/a.bin",
    "file.txt",
  ]) {
    await expect(read(name)).rejects.toThrow("Invalid geometry");
  }

  await expect(attachment("map.png")).rejects.toThrow("Invalid geometry");
  expect(requests).toEqual([]);

  const results = await Promise.all([read("./textures/face%20A.png"), read("textures/face A.png")]);
  expect(requests).toEqual(["/api/threads/current/files/download?path=.%2Fmodels%2Ftoy%2Ftextures%2Fface+A.png"]);
  expect(results[0]).toEqual(new Uint8Array([9, 8]));
  expect(results[1]).toBe(results[0]);
});

test("concurrent linked files share the model's byte limit and cancel excess streams", async () => {
  let cancelled = 0;
  const file = { size: BigInt(MODEL_PREVIEW_BYTES - 3), sha256: "" };

  const read = resources(
    { threadId: "current", path: "./scene.gltf" },
    file,
    new AbortController().signal,
    Number(file.size),
    async () => {
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            controller.enqueue(new Uint8Array([1, 2]));
            controller.close();
          },
          cancel() {
            cancelled++;
          },
        },
        { highWaterMark: 0 },
      );

      return new Response(stream, { headers: { "content-length": "2" } });
    },
  );

  const [first, second] = await Promise.allSettled([read("model.bin"), read("map.png")]);
  expect(first).toEqual({ status: "fulfilled", value: new Uint8Array([1, 2]) });
  expect(second.status).toBe("rejected");

  if (second.status === "rejected") expect(second.reason).toBeInstanceOf(ModelLimit);
  expect(cancelled).toBe(1);
});
