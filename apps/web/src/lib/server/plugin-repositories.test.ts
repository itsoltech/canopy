import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { isString } from "@canopy/domain/json";
import { getRequest, setResponse } from "@sveltejs/kit/node";
import { readPluginPackage } from "#lib/features/plugins/installation/package.ts";
import { createPluginRepositoryPost } from "./plugin-repositories.ts";
import type { RepositoryFetch } from "./plugin-repository-transport.ts";

const endpoint = new URL("https://canopy.example/api/plugin-repositories");
const gitHub = "https://github.com/example/plugin";
const gitLab = "https://gitlab.com/group/subgroup/Plugin";
const revision = "a".repeat(40);
const root = "b".repeat(40);
const child = "c".repeat(40);
const entry = "export function run() {}";

const manifest = JSON.stringify({
  id: "example.plugin",
  name: "Fixture plugin",
  version: "1.0.0",
  apiVersion: 1,
  entry: "dist/plugin.js",
  contributions: {},
});

function blobSha(contents: string | Uint8Array): string {
  return createHash("sha1")
    .update(`blob ${Buffer.byteLength(contents)}\0`)
    .update(contents)
    .digest("hex");
}

function post(body: string, origin = endpoint.origin): Request {
  return new Request(endpoint, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-requested-with": "canopy",
      origin,
      authorization: "Do not forward",
      cookie: "session=do-not-forward",
    },
  });
}

function trackFetch(send: RepositoryFetch) {
  const calls: string[] = [];

  const fetcher: RepositoryFetch = (url, init) => {
    const headers = new Headers(init.headers);
    expect(init.redirect).toBe("manual");
    expect(init.credentials).toBe("omit");
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("authorization")).toBeNull();
    calls.push(url.href);

    return send(url, init);
  };

  return { calls, handle: createPluginRepositoryPost(fetcher) };
}

function githubFiles(rawEntry = () => new Response(entry)): RepositoryFetch {
  return async (url) => {
    switch (url.href) {
      case "https://api.github.com/repos/example/plugin":
        return Response.json({ id: 64, private: false, full_name: "Example/Plugin" });
      case "https://api.github.com/repositories/64/commits/HEAD":
        return Response.json({ sha: revision, commit: { tree: { sha: root } } });
      case `https://api.github.com/repositories/64/git/trees/${root}`:
        return Response.json({
          truncated: false,
          tree: [
            { path: "canopy.plugin.json", type: "blob", mode: "100644", sha: blobSha(manifest) },
            { path: "dist", type: "tree", mode: "040000", sha: child },
          ],
        });
      case `https://api.github.com/repositories/64/git/trees/${child}`:
        return Response.json({
          truncated: false,
          tree: [{ path: "plugin.js", type: "blob", mode: "100644", sha: blobSha(entry) }],
        });
      case `https://raw.githubusercontent.com/example/plugin/${revision}/canopy.plugin.json`:
        return new Response(manifest);
      case `https://raw.githubusercontent.com/example/plugin/${revision}/dist/plugin.js`:
        return rawEntry();
      default:
        throw new Error(`Unexpected fixture request ${url.href}`);
    }
  };
}

describe("plugin repository transport", () => {
  test("packages only manifest files whose GitHub raw bytes match the default commit obtained by stable ID", async () => {
    const { handle } = trackFetch(githubFiles());
    const response = await handle(post(JSON.stringify({ url: "https://GitHub.com/Example/Plugin.git" })), endpoint);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-canopy-plugin-repository")).toBe(gitHub);
    expect(response.headers.get("x-canopy-plugin-repository-id")).toBe("64");
    expect(response.headers.get("x-canopy-plugin-commit")).toBe(revision);
    const imported = await readPluginPackage(await response.blob());

    expect(imported.manifest.id).toBe("example.plugin");
    expect(imported.source).toBe(entry);
    expect([...imported.assets.keys()]).toEqual(["dist/plugin.js"]);
  });

  test("requires a matching repository identity before checking the previous commit", async () => {
    const { calls, handle } = trackFetch(githubFiles());

    const response = await handle(
      post(JSON.stringify({ url: gitHub, previous: { repositoryId: "63", commit: revision } })),
      endpoint,
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      message: "This address now points to a different repository. Verify the source before importing again.",
    });
    expect(calls).toEqual(["https://api.github.com/repos/example/plugin"]);
  });

  test("returns an empty 204 for a matching identity and HEAD without downloading files", async () => {
    const { calls, handle } = trackFetch(githubFiles());

    const response = await handle(
      post(JSON.stringify({ url: gitHub, previous: { repositoryId: "64", commit: revision } })),
      endpoint,
    );

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(calls).toEqual([
      "https://api.github.com/repos/example/plugin",
      "https://api.github.com/repositories/64/commits/HEAD",
    ]);
  });

  test("rejects foreign browser origins, arbitrary URLs and redirects before reaching other hosts", async () => {
    const { calls, handle } = trackFetch(
      async () => new Response(null, { status: 301, headers: { location: "http://127.0.0.1:8080/" } }),
    );

    expect((await handle(post(JSON.stringify({ url: gitHub }), "https://different.example"), endpoint)).status).toBe(
      403,
    );
    expect((await handle(post(JSON.stringify({ url: "https://github.com@127.0.0.1/a/b" })), endpoint)).status).toBe(
      400,
    );
    expect(calls).toEqual([]);

    const response = await handle(post(JSON.stringify({ url: gitHub })), endpoint);

    expect(response.status).toBe(409);
    expect(calls).toEqual(["https://api.github.com/repos/example/plugin"]);
  });

  test("answers with JSON through adapter-node when a chunked request exceeds the body cap", async () => {
    const { calls, handle } = trackFetch(githubFiles());

    const server = createServer((req, res) => {
      const request = getRequest({ request: req, response: res, base: endpoint.origin });
      handle(request, endpoint)
        .then((response) => setResponse(res, response))
        .catch((cause: unknown) => res.destroy(cause instanceof Error ? cause : new Error(String(cause))));
    });

    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));

    try {
      const address = server.address();

      if (!address || isString(address)) throw new Error("Missing test HTTP address.");

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(2049).fill(32));
          controller.close();
        },
      });

      const response = await fetch(`http://127.0.0.1:${address.port}${endpoint.pathname}`, {
        method: "POST",
        body,
        headers: { "content-type": "application/json", "x-requested-with": "canopy" },
      });

      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ message: "Use a shorter repository request." });
      expect(calls).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((closed) => server.close(() => closed()));
    }
  });

  test("rejects a raw response from the wrong blob even when it came from the pinned URL", async () => {
    const { handle } = trackFetch(githubFiles(() => new Response("export function run() { return 1 }")));
    const response = await handle(post(JSON.stringify({ url: gitHub })), endpoint);

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      message: "The downloaded file did not match the repository commit. Try again later.",
    });
  });

  test("cancels a streamed upstream source after 512 KiB without relying on Content-Length", async () => {
    let cancelled = false;

    const { handle } = trackFetch(
      githubFiles(
        () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.enqueue(new Uint8Array(256 * 1024));
              },
              cancel() {
                cancelled = true;
              },
            }),
          ),
      ),
    );

    const response = await handle(post(JSON.stringify({ url: gitHub })), endpoint);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ message: "Keep the plugin entry within 512 KiB." });
    expect(cancelled).toBe(true);
  });

  test("enforces the complete ZIP budget even when each media file fits its individual cap", async () => {
    const dataLength = 1_800_000;
    const wave = Buffer.alloc(44 + dataLength);
    wave.write("RIFF", 0);
    wave.writeUInt32LE(wave.length - 8, 4);
    wave.write("WAVEfmt ", 8);
    wave.writeUInt32LE(16, 16);
    wave.writeUInt16LE(1, 20);
    wave.writeUInt16LE(2, 22);
    wave.writeUInt32LE(48_000, 24);
    wave.writeUInt32LE(192_000, 28);
    wave.writeUInt16LE(4, 32);
    wave.writeUInt16LE(16, 34);
    wave.write("data", 36);
    wave.writeUInt32LE(dataLength, 40);
    const assets = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`sound${i}`, `sound${i}.wav`]));

    const packageManifest = JSON.stringify({
      id: "example.plugin",
      name: "Fixture plugin",
      version: "1.0.0",
      apiVersion: 1,
      assets,
      contributions: {},
    });

    const assetSha = blobSha(wave);
    const github = githubFiles();

    const { handle } = trackFetch(async (url, init) => {
      if (url.pathname === `/repositories/64/git/trees/${root}`) {
        return Response.json({
          truncated: false,
          tree: [
            { path: "canopy.plugin.json", type: "blob", mode: "100644", sha: blobSha(packageManifest) },
            ...Object.values(assets).map((path) => ({ path, type: "blob", mode: "100644", sha: assetSha })),
          ],
        });
      }

      if (url.hostname === "raw.githubusercontent.com") {
        return new Response(url.pathname.endsWith(".wav") ? wave : packageManifest);
      }

      return github(url, init);
    });

    const response = await handle(post(JSON.stringify({ url: gitHub })), endpoint);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ message: "Keep the plugin package under 8 MiB." });
  });

  test("pins all GitLab tree lookups to HEAD and rejects symlinks before their blob download", async () => {
    const project = "https://gitlab.com/api/v4/projects/20/repository";

    const { calls, handle } = trackFetch(async (url) => {
      switch (url.href) {
        case "https://gitlab.com/api/v4/projects/group%2Fsubgroup%2FPlugin":
          return Response.json({ id: 20, visibility: "public", path_with_namespace: "group/subgroup/Plugin" });
        case `${project}/commits/HEAD`:
          return Response.json({ id: revision });
        case `${project}/tree?ref=${revision}&path=&per_page=100&page=1`:
          return Response.json([
            { path: "canopy.plugin.json", id: blobSha(manifest), type: "blob", mode: "100644" },
            { path: "dist", id: child, type: "tree", mode: "040000" },
          ]);
        case `${project}/blobs/${blobSha(manifest)}/raw`:
          return new Response(manifest);
        case `${project}/tree?ref=${revision}&path=dist&per_page=100&page=1`:
          return Response.json(
            Array.from({ length: 100 }, (_, i) => ({
              path: `dist/fixture-${i}.js`,
              id: child,
              type: "blob",
              mode: "100644",
            })),
          );
        case `${project}/tree?ref=${revision}&path=dist&per_page=100&page=2`:
          return Response.json([{ path: "dist/plugin.js", id: blobSha(entry), type: "blob", mode: "120000" }]);
        default:
          throw new Error(`Unexpected fixture request ${url.href}`);
      }
    });

    const response = await handle(post(JSON.stringify({ url: gitLab })), endpoint);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'Publish "dist/plugin.js" as a regular repository file or directory.',
    });
    expect(calls.filter((url) => url.includes("/blobs/"))).toEqual([`${project}/blobs/${blobSha(manifest)}/raw`]);
  });
});
