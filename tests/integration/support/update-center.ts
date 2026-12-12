import { afterEach, expect } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import { createHash, randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CliInstallMethod, CliToolSchema, CliToolsReportSchema, Provider, update } from "@canopy/contracts";
import { CLI_INSTALL_UPGRADE_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDirs } from "@canopy/testing";
import { createGrpcClientTransport } from "@canopy/transport";
import type { ReleaseManifest } from "@canopy/updater";
import { openScriptedSqliteTestGateway } from "./gateway-sqlite.ts";
import type { ScriptedTestGateway } from "./gateway.ts";

type Cleanups = (() => Promise<void> | void)[];

export function updateCenterFixture() {
  const tempDir = tempDirs();
  const cleanups: Cleanups = [];

  afterEach(async () => {
    for (const close of cleanups.splice(0).reverse()) await close();
  });

  return (kind: "binary" | "docker" = "binary", version = "2.0.0", idle?: () => Promise<boolean>) =>
    openFixture(tempDir("canopy-update-center-"), cleanups, kind, version, idle);
}

async function openFixture(
  directory: string,
  cleanups: Cleanups,
  kind: "binary" | "docker",
  version: string,
  idle?: () => Promise<boolean>,
) {
  const binary = join(directory, "gateway");
  await writeFile(binary, "old gateway", { mode: 0o700 });
  const bytes = "new gateway and worker fixture";
  const hash = createHash("sha256").update(bytes).digest("hex");
  const gatewayOs = process.platform === "darwin" ? "darwin" : "linux";
  const gatewayArch = process.arch === "arm64" ? "arm64" : "x64";

  const manifest: ReleaseManifest = {
    schema: 1,
    version: "2.0.0",
    channel: "stable",
    commit: "abcdef0",
    published_at: "2026-11-04T00:00:00Z",
    protocol: { worker_link: 1, update: 1 },
    assets: (
      [
        { app: "gateway", os: gatewayOs, arch: gatewayArch },
        { app: "worker", os: "linux", arch: "x64" },
      ] as const
    ).map(({ app, os, arch }) => ({
      app,
      os,
      arch,
      name: `canopy-${app}-${os}-${arch}`,
      url: "https://releases.fixture/binary",
      sha256: hash,
      size: bytes.length,
    })),
  };

  const release = {
    tag_name: "v2.0.0",
    draft: false,
    prerelease: false,
    assets: [{ name: "manifest.json", browser_download_url: "https://releases.fixture/manifest" }],
  };

  const registry = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => Response.json({ latest: "2.0.0", version: "2.0.0" }),
  });

  cleanups.push(() => registry.stop(true));
  let restarted = false;
  let downloads = 0;

  const file = join(directory, "gateway.sqlite");
  const key = randomBytes(32);

  const open = (previous?: ScriptedTestGateway) =>
    openScriptedSqliteTestGateway(
      file,
      key,
      {
        updates: {
          sqlite: true,
          kind,
          version,
          binaryPath: binary,
          cacheDir: join(directory, "cache"),
          ...(idle && { idle }),
          restart: async () => {
            restarted = true;
          },
          source: {
            baseUrl: "https://releases.fixture",
            fetch: async (input) => {
              const path = new URL(String(input)).pathname;

              if (path === "/binary") {
                downloads++;

                return new Response(bytes);
              }

              if (path.startsWith("/manifest"))
                return Response.json({ ...manifest, version: path.slice("/manifest/".length) || manifest.version });

              if (path.includes("/tags/")) {
                const requestedVersion = path.split("/tags/v")[1] || manifest.version;

                return Response.json({
                  ...release,
                  tag_name: `v${requestedVersion}`,
                  assets: [
                    {
                      name: "manifest.json",
                      browser_download_url: `https://releases.fixture/manifest/${requestedVersion}`,
                    },
                  ],
                });
              }

              return Response.json([release]);
            },
          },
        },
        cliLatest: {
          sources: {
            claude: `${registry.url}`,
            codex: `${registry.url}`,
            grok: `${registry.url}`,
            antigravity: `${registry.url}`,
          },
          allowHttpForTests: true,
        },
        worker: { hello: { capabilities: ["cli_install", CLI_INSTALL_UPGRADE_ONLY_CAPABILITY] } },
      },
      previous,
    );

  const first = await connectUpdates(await open(), cleanups);

  return {
    ...first,
    restarted: () => restarted,
    downloads: () => downloads,
    async replaceGateway() {
      await first.close();

      return connectUpdates(await open(first.gateway), cleanups);
    },
  };
}

async function connectUpdates(gateway: ScriptedTestGateway, cleanups: Cleanups) {
  const abort = new AbortController();
  let closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    abort.abort();
    gateway.core.updateCenter.stop();
    gateway.core.updates.close();
    await gateway.close();
  };

  cleanups.push(close);
  await gateway.core.updates.start();
  await gateway.core.updates.check();
  await gateway.core.cli.latest.refresh();
  await cliReport(gateway, "1.0.0");
  const client = createClient(update.UpdateService, createGrpcClientTransport({ baseUrl: gateway.grpcUrl }));
  const headers = { authorization: `Bearer ${gateway.workerCredential}` };

  const hello = {
    workerId: gateway.workerId,
    version: "1.0.0",
    installKind: "binary",
    os: "linux",
    arch: "x64",
    minWorkerLinkProtocol: 1,
    workerLinkProtocol: 1,
  };

  const iterator = client.watch(hello, { headers, signal: abort.signal })[Symbol.asyncIterator]();
  const opened = await iterator.next();
  expect(opened.value?.gateway?.healthy).toBe(true);

  return { gateway, client, headers, hello, iterator, close };
}

function cliReport(gateway: ScriptedTestGateway, version: string) {
  const tool = create(CliToolSchema, {
    provider: Provider.CLAUDE,
    method: CliInstallMethod.NATIVE,
    version,
    installable: true,
  });

  return gateway.core.cli.report(
    gateway.core.link.connections.get(gateway.workerId)!,
    create(CliToolsReportSchema, {
      os: "linux",
      arch: "x64",
      tools: [tool],
    }),
  );
}

export async function workerCommand(
  f: Awaited<ReturnType<typeof connectUpdates>>,
  center = f.gateway.core.updateCenter,
) {
  let event = await f.iterator.next();

  while (!event.value?.command) {
    if (event.done) throw new Error("The worker update stream ended before sending a command");
    event = await f.iterator.next();
  }

  // Finish the bulk launch before simulating a result; Hello and bulk must share the durable command.
  await center.tick();
  const stored = (await f.gateway.core.updates.options.persistence.workers()).find((w) => w.id === f.gateway.workerId);
  expect(stored?.command?.id).toBe(event.value.command.id);

  return event.value.command;
}
