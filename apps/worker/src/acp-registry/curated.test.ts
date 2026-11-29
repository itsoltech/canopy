import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runProcess } from "@canopy/process-governor";
import { tempDir } from "@canopy/testing";
import { piAdapter, piEngine, releaseBinary } from "./curated.ts";
import { type RegistryDownload, RegistryHttpError } from "./download.ts";
import { inspectManagedAcp } from "./managed.ts";
import { packageEnvironment } from "./packages.ts";
import { AcpRegistry } from "./registry.ts";

function reply(content: string, finalUrl?: string) {
  return {
    status: 200,
    headers: new Headers(),
    ...(finalUrl && { finalUrl }),
    close() {},
    body: (async function* () {
      yield Buffer.from(content);
    })(),
  };
}

test("curated release lookup pins the publisher's tag, platform and exact checksum filename", async () => {
  const releases = "https://github.com/can1357/oh-my-pi/releases";
  const sum = "01".repeat(32);
  let page = releases + "/tag/v1.2.3";
  let checksums = `${"ab".repeat(32)}  omp-linux-arm64\n${sum}  omp-linux-musl-arm64\n`;
  const requests: string[] = [];

  const open: RegistryDownload = async (url) => {
    requests.push(url);

    if (url === releases + "/latest") return reply("", page);

    if (url === releases + "/download/v1.2.3/SHA256SUMS.txt") return reply(checksums);
    throw new RegistryHttpError(404);
  };

  const signal = new AbortController().signal;
  const source = await releaseBinary("oh-my-pi", "linux-aarch64-musl", open, signal);
  expect(source?.dist).toMatchObject({
    archive: releases + "/download/v1.2.3/omp-linux-musl-arm64",
    sha256: sum,
    args: ["acp"],
  });
  requests.length = 0;
  checksums = checksums.replace("omp-linux-musl-arm64", "other-omp-linux-musl-arm64");
  await expect(releaseBinary("oh-my-pi", "linux-aarch64-musl", open, signal, "1.2.3")).rejects.toThrow(
    "unique SHA-256",
  );
  expect(requests).toEqual([releases + "/download/v1.2.3/SHA256SUMS.txt"]);
  page = "https://github.com/other/oh-my-pi/releases/tag/v1.2.3";
  await expect(releaseBinary("oh-my-pi", "darwin-aarch64", open, signal)).rejects.toThrow("outside its release tags");
});

const windows = process.platform === "win32";
const npm = Bun.which(windows ? "npm.cmd" : "npm");

test.skipIf(!npm || !Bun.which("node"))(
  "updating just the compatible Pi engine activates the newly installed pair",
  async () => {
    const root = tempDir("canopy-pi-packages-");

    const releases = [
      { name: piAdapter, version: "0.1.9", command: "openma-pi-acp" },
      ...["1.6.0", "1.7.0", "2.0.0"].map((version) => ({ name: piEngine, version, command: "pi" })),
    ];

    const adapterBin = `#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
const selected = process.argv.indexOf("--pi-package-dir");
const engine = JSON.parse(readFileSync(join(process.argv[selected + 1], "package.json")));
console.log(JSON.stringify([engine.name, engine.version, process.argv.slice(2, selected)]));`;

    const tarballs = new Map<string, Uint8Array>();

    const packages = await Promise.all(
      releases.map(async ({ name, version, command }) => {
        const pkg = {
          name,
          version,
          bin: { [command]: "bin.mjs" },
          ...(name === piAdapter && { peerDependencies: { [piEngine]: ">=1.0.0 <2" } }),
        };

        const tar = await new Bun.Archive(
          {
            "package/package.json": JSON.stringify(pkg),
            "package/bin.mjs": name === piAdapter ? adapterBin : "#!/usr/bin/env node\n",
          },
          { compress: "gzip" },
        ).bytes();

        const path = `/${command}-${version}.tgz`;
        tarballs.set(path, tar);

        return { ...pkg, path, integrity: `sha512-${createHash("sha512").update(tar).digest("base64")}` };
      }),
    );

    let offerNewEngine = false;

    function index(name: string, base: URL) {
      const available = packages.filter((pkg) => pkg.name === name && (offerNewEngine || pkg.version !== "1.7.0"));

      return {
        name,
        "dist-tags": { latest: name === piEngine ? "2.0.0" : "0.1.9" },
        versions: Object.fromEntries(
          available.map(({ path, integrity, ...pkg }) => [
            pkg.version,
            { ...pkg, dist: { tarball: new URL(path, base).href, integrity } },
          ]),
        ),
      };
    }

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        const archive = tarballs.get(url.pathname);

        return archive ? new Response(archive) : Response.json(index(decodeURIComponent(url.pathname.slice(1)), url));
      },
    });

    try {
      const manager = join(root, windows ? "npm.cmd" : "npm");
      const override = "--registry=" + server.url.href;
      await writeFile(
        manager,
        windows ? `@echo off\r\ncall "${npm}" %* "${override}"\r\n` : `#!/bin/sh\nexec "${npm}" "$@" "${override}"\n`,
        { mode: 0o700 },
      );

      const open: RegistryDownload = async (url) => {
        const path = decodeURIComponent(new URL(url).pathname);

        if (path === "/" + piAdapter + "/latest") return reply(JSON.stringify(packages[0]));

        if (path === "/" + piEngine) return reply(JSON.stringify(index(piEngine, server.url)));
        throw new RegistryHttpError(404);
      };

      let packageManager: string | null = manager;

      const registry = new AcpRegistry(open, () => ({
        target: undefined,
        npm: packageManager,
        uv: null,
        python: null,
      }));

      const initial = await registry.install(root, "pi", "0.1.9+pi.1.6.0");
      expect(initial.launchArgs).toEqual([]);

      const launch = async (path: string) => {
        const result = await runProcess(
          {
            argv: [path, "--model", "choice with spaces"],
            cwd: root,
            env: { ...packageEnvironment(root), PI_ACP_PI_PACKAGE_DIR: join(root, "unrelated") },
          },
          { kind: "probe" },
        );

        expect(result.code).toBe(0);

        return JSON.parse(result.stdout);
      };

      expect(await launch(initial.executablePath)).toEqual([piEngine, "1.6.0", ["--model", "choice with spaces"]]);
      offerNewEngine = true;
      packageManager = null;
      const version = await registry.latest("pi");
      expect(version).toBe("0.1.9+pi.1.7.0");
      await expect(registry.update(root, initial.executablePath, version)).rejects.toThrow("Install Node.js and npm");
      expect(inspectManagedAcp(root, initial.executablePath)?.version).toBe("0.1.9+pi.1.6.0");
      packageManager = manager;
      await registry.update(root, initial.executablePath, version);
      const active = inspectManagedAcp(root, initial.executablePath);
      expect(active?.version).toBe(version);
      expect(await launch(active!.executablePath)).toEqual([piEngine, "1.7.0", ["--model", "choice with spaces"]]);
    } finally {
      await server.stop(true);
    }
  },
  15_000,
);
