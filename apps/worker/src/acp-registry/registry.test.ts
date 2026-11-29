import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFile, readFile, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { tempDirs } from "@canopy/testing";
import { runProcess } from "@canopy/process-governor";
import { Header } from "tar";
import { z } from "zod";
import { registryUrl, type RegistryDownload } from "./download.ts";
import { inspectAcpProfile } from "../config/acp-profile.ts";
import { resolveProfiles, type ProviderProfileConfig } from "../providers/profiles.ts";
import { inspectManagedAcp } from "./managed.ts";
import { registryHost } from "./host.ts";
import type { RegistryHost } from "./manifest.ts";
import { AcpRegistry } from "./registry.ts";

const temp = tempDirs();
const host: RegistryHost = { target: "linux-x86_64", npm: null, uv: null, python: null };
const archivedCommand = process.platform === "win32" ? "agent.cmd" : "agent";
const asset = "https://packages.example.org/releases/agent";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

interface FixtureDistribution {
  binary?: Record<
    string,
    { archive: string; cmd: string; args?: string[]; env?: Record<string, string>; sha256?: string }
  >;
  npx?: { package: string; args?: string[] };
  uvx?: { package: string; args?: string[]; env?: Record<string, string> };
}

const agent = (id: string, distribution: FixtureDistribution, version = "1.2.3") => ({
  id,
  name: `Agent ${id}`,
  description: "ACP on stdio",
  version,
  distribution,
});

const binary = (archive: string, cmd = `./bin/${archivedCommand}`, fields = {}) => ({
  binary: { "linux-x86_64": { archive, cmd, args: ["acp"], ...fields } },
});

function source(entries: ReturnType<typeof agent>[], worker = host) {
  const files = new Map<string, Uint8Array>();
  const requests: string[] = [];

  const open: RegistryDownload = async (url) => {
    requests.push(url);

    const bytes =
      url === registryUrl ? Buffer.from(JSON.stringify({ version: "1.0.0", agents: entries })) : files.get(url);

    if (!bytes) throw new Error("fixture-private-transport-diagnostic");

    return {
      status: 200,
      headers: new Headers(),
      close() {},
      body: (async function* () {
        yield bytes;
      })(),
    };
  };

  return {
    files,
    requests,
    registry: new AcpRegistry(open, () => worker),
    open,
  };
}

test("browse selects a compatible host and runner, caches the index, and install revalidates the pin", async () => {
  const rows = [
    agent("copilot", { npx: { package: "@fixture/copilot@1.2.3", args: ["--acp"] } }),
    agent("arm", { binary: { "linux-aarch64": { archive: asset, cmd: "./agent" } } }),
    agent("musl", { binary: { "linux-x86_64-musl": { archive: asset, cmd: "./agent" } } }),
    agent("external", { npx: { package: asset } }),
    agent("drift", { npx: { package: "pkg@2.0.0" } }),
    agent("unusable-argv", { npx: { package: "agent", args: ["x".repeat(1025)] } }),
    agent("unsafe-command", binary(asset, "../agent")),
    agent("unsupported", binary(asset + ".tar.bz2")),
    agent("private-address", binary("https://127.0.0.1/agent")),
    agent("internal-credential", binary("https://user:password@packages.example.org/agent")),
    agent("python", { uvx: { package: "fast-agent==1.2.3" } }),
    agent("opencode", binary(asset + ".tar.gz")),
  ];

  const worker = { ...host, npm: "npm" };
  const { registry, requests } = source(rows, worker);
  const [list, search] = await Promise.all([registry.list(""), registry.list("pILot")]);
  expect(list.map((item) => item.id)).toEqual(["copilot", "opencode"]);
  expect(search).toEqual([{ id: "copilot", name: "Agent copilot", version: "1.2.3", description: "ACP on stdio" }]);
  await expect(registry.list("x".repeat(129))).rejects.toThrow("128");
  expect(requests.filter((url) => url === registryUrl)).toEqual([registryUrl]);
  const beforeInstall = requests.length;

  rows[0] = agent("copilot", { npx: { package: "@fixture/copilot@1.2.4" } }, "1.2.4");
  const dir = temp("acp-registry-pin-");
  await expect(registry.install(dir, "copilot", "1.2.3")).rejects.toThrow("no longer in the ACP Registry");
  await expect(registry.install(dir, asset, "1.2.4")).rejects.toThrow("Select an agent ID");
  expect(requests.slice(beforeInstall)).toEqual([registryUrl]);
  expect(await readdir(dir)).toEqual([]);
});

test("concurrent installs publish a complete tar distribution once, match uppercase SHA-256 and reuse it after restart", async () => {
  const url = asset + ".tgz";

  const bytes = await new Bun.Archive(
    {
      [`release/bin/${archivedCommand}`]: "#!/bin/sh\nexit 0\n",
      "release/data/release.txt": "sibling asset",
    },
    { compress: "gzip" },
  ).bytes();

  const row = agent(
    "opencode",
    binary(url, `./bin/${archivedCommand}`, {
      sha256: sha(bytes).toUpperCase(),
      env: { AGENT_MODE: "worker" },
    }),
  );

  const f = source([row]);
  f.files.set(url, bytes);
  const dir = temp("acp-registry-tar-");

  const [a, b] = await Promise.all([
    f.registry.install(dir, "opencode", row.version),
    f.registry.install(dir, "opencode", row.version),
  ]);

  expect(a).toEqual(b);
  expect(a.launchArgs).toEqual(["acp"]);
  expect(a.env).toEqual([{ name: "AGENT_MODE", value: "worker" }]);
  expect(await readFile(a.executablePath, "utf8")).toBe("#!/bin/sh\nexit 0\n");
  expect(await readFile(join(dirname(a.executablePath), "..", "data", "release.txt"), "utf8")).toBe("sibling asset");
  f.files.delete(url);
  const restart = new AcpRegistry(f.open, () => host);
  expect(await restart.install(dir, "opencode", row.version)).toEqual(a);
  expect(f.requests.filter((request) => request === url)).toHaveLength(1);
  expect(f.requests.filter((request) => request === registryUrl)).toHaveLength(3);
});

test("ZIP extraction preserves sibling files and a failed integrity check can retry at the same pin", async () => {
  const bytes = await Bun.file(new URL("./fixtures/agent.zip", import.meta.url)).bytes();
  const url = asset + ".zip";
  const row = agent("zip", binary(url, `./bin/${archivedCommand}`, { sha256: sha(bytes) }));
  const f = source([row]);
  f.files.set(url, new Uint8Array([1]));
  const dir = temp("acp-registry-zip-");
  await expect(f.registry.install(dir, row.id, row.version)).rejects.toThrow("SHA-256");
  const parent = join(dir, "acp-registry", row.id, row.version, "linux-x86_64");
  expect(await readdir(parent)).toEqual([]);
  expect(await readdir(join(dir, "acp-registry", ".staging"))).toEqual([]);
  f.files.set(url, bytes);
  const result = await f.registry.install(dir, row.id, row.version);
  expect(await readFile(join(dirname(result.executablePath), "..", "message.txt"), "utf8")).toBe("ACP ZIP fixture\n");
  expect(await readFile(result.executablePath, "utf8")).toContain("message.txt");
  expect(await readdir(parent)).toHaveLength(1);
});

test("link entries and traversal in tar archives are rejected before writing to the filesystem", async () => {
  const dir = temp("acp-registry-links-");
  const sentinel = join(dir, "existing.txt");
  await writeFile(sentinel, "original");

  for (const data of [
    { type: "SymbolicLink" as const, path: "bin/agent", linkpath: sentinel },
    { type: "Link" as const, path: "bin/agent", linkpath: sentinel },
    { type: "File" as const, path: sentinel },
  ]) {
    const header = Buffer.alloc(512);
    new Header({ size: 0, mode: 0o644, ...data }).encode(header);
    const url = asset + ".tar.gz";
    const row = agent("unsafe", binary(url));
    const f = source([row]);
    f.files.set(url, gzipSync(Buffer.concat([header, Buffer.alloc(1024)])));
    await expect(f.registry.install(dir, row.id, row.version)).rejects.toThrow("unsafe or unsupported entry");
    expect(await readFile(sentinel, "utf8")).toBe("original");
    expect(await readdir(join(dir, "acp-registry", row.id, row.version, "linux-x86_64"))).toEqual([]);
  }
});

test("ZIP symlinks cannot be installed as commands", async () => {
  const bytes = Buffer.from(await Bun.file(new URL("./fixtures/agent.zip", import.meta.url)).bytes());
  const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  expect(central).toBeGreaterThan(0);
  bytes.writeUInt32LE((0o120755 * 65536) >>> 0, central + 38);
  const row = agent("unsafe-zip", binary(asset + ".zip"));
  const f = source([row]);
  f.files.set(asset + ".zip", bytes);
  await expect(f.registry.install(temp("acp-registry-zip-link-"), row.id, row.version)).rejects.toThrow(
    "unsafe or unsupported entry",
  );
});

const local = registryHost();
const harmlessExecutable = Bun.which(process.platform === "win32" ? "where.exe" : "true");

test.skipIf(!harmlessExecutable || !local.target)(
  "raw distributions with query filenames publish a runnable native executable",
  async () => {
    const windows = process.platform === "win32";
    const filename = windows ? "tool.exe" : "tool";
    const url = "https://packages.example.org/download/?version=1.2.3&file=fixture-1.2.3.bin";

    const row = agent("raw", {
      binary: { [local.target!]: { archive: url, cmd: "./" + filename, args: windows ? ["where.exe"] : [] } },
    });

    const f = source([row], local);
    const dir = temp("acp-registry-raw-");
    f.files.set(url, Buffer.from("<html>download error</html>"));
    await expect(f.registry.install(dir, row.id, row.version)).rejects.toThrow("not a native executable");
    const native = await readFile(harmlessExecutable!);
    f.files.set(url, native);
    const result = await f.registry.install(dir, row.id, row.version);
    expect(await readFile(result.executablePath)).toEqual(native);
    expect((await runProcess({ argv: [result.executablePath, ...result.launchArgs] }, { kind: "probe" })).code).toBe(0);
  },
);

test("cancelling a streaming install cleans its staging directory without publishing an executable", async () => {
  const url = asset;
  const row = agent("interrupted", binary(url));
  const f = source([row]);
  const entered = Promise.withResolvers<void>();

  const open: RegistryDownload = (request, signal) =>
    request !== url
      ? f.open(request, signal)
      : Promise.resolve({
          status: 200,
          headers: new Headers(),
          close() {},
          body: (async function* () {
            yield Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
            entered.resolve();
            await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
            signal.throwIfAborted();
          })(),
        });

  const aborted = new AbortController();
  const dir = temp("acp-registry-cancel-");
  const worker = new AcpRegistry(open, () => host);
  const pending = worker.install(dir, row.id, row.version, aborted.signal);
  await entered.promise;
  aborted.abort();
  await expect(pending).rejects.toThrow("interrupted");
  expect(await readdir(join(dir, "acp-registry", ".staging"))).toEqual([]);
  expect(await readdir(join(dir, "acp-registry", row.id, row.version, "linux-x86_64"))).toEqual([]);
});

const invocation = z.object({
  args: z.array(z.string()),
  cwd: z.string(),
  ambientCredentials: z.boolean(),
  privateHome: z.boolean(),
  usesUserConfig: z.boolean(),
});

async function packageManager(scratch: string) {
  const script = join(scratch, "package-manager.mjs");
  await copyFile(new URL("./fixtures/package-manager.mjs", import.meta.url), script);
  const windows = process.platform === "win32";
  const manager = join(scratch, windows ? "manager.cmd" : "manager");
  await writeFile(
    manager,
    windows
      ? `@echo off\r\n"${process.execPath}" "%~dp0package-manager.mjs" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
    { mode: 0o700 },
  );

  const configure = (version: string, fail = false) =>
    writeFile(
      join(scratch, "fixture.json"),
      JSON.stringify({
        version,
        fail,
        ambientNpmrc: process.env["NPM_CONFIG_USERCONFIG"],
        ambientHome: process.env["HOME"],
      }),
    );

  const calls = async () =>
    (await readFile(join(scratch, "calls.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => invocation.parse(JSON.parse(line)));

  return { manager, configure, calls };
}

test("npm checks the installed version and exposes the persistent bin using isolated installer credentials", async () => {
  const scratch = temp("acp-registry-npm-");
  const config = join(scratch, "owner.npmrc");
  const before = { npmrc: process.env["NPM_CONFIG_USERCONFIG"], token: process.env["NPM_TOKEN"] };
  process.env["NPM_CONFIG_USERCONFIG"] = config;
  process.env["NPM_TOKEN"] = "synthetic-test-value";

  try {
    const runner = await packageManager(scratch);
    const worker = { ...host, npm: runner.manager };
    const row = agent("copilot", { npx: { package: "@fixture/copilot@1.2.3", args: ["--acp"] } });
    const f = source([row], worker);
    const dir = join(scratch, "data");
    await runner.configure("1.2.2");
    await expect(f.registry.install(dir, row.id, row.version)).rejects.toThrow("selected package version");
    await runner.configure("1.2.3");
    const installed = await f.registry.install(dir, row.id, row.version);
    expect(installed.launchArgs).toEqual(["--acp"]);
    expect(basename(installed.executablePath)).toBe(process.platform === "win32" ? "copilot.cmd" : "copilot");
    expect(await Bun.file(installed.executablePath).exists()).toBe(true);
    const calls = await runner.calls();
    expect(calls).toHaveLength(2);

    for (const call of calls) {
      expect(call.args).toContain("--registry=https://registry.npmjs.org/");
      expect(call.args.at(-1)).toBe("@fixture/copilot@1.2.3");
      expect(call.ambientCredentials).toBe(false);
      expect(call.usesUserConfig).toBe(false);
      expect(call.privateHome).toBe(true);
    }

    await runner.configure("1.2.3", true);
    expect(await new AcpRegistry(f.open, () => worker).install(dir, row.id, row.version)).toEqual(installed);
    const failing = f.registry.install(join(scratch, "other"), row.id, row.version);
    await expect(failing).rejects.toThrow("npm installation failed");
    await expect(failing).rejects.not.toThrow("fixture-private-diagnostic");
    expect(await runner.calls()).toHaveLength(3);
  } finally {
    if (before.npmrc === undefined) delete process.env["NPM_CONFIG_USERCONFIG"];
    else process.env["NPM_CONFIG_USERCONFIG"] = before.npmrc;

    if (before.token === undefined) delete process.env["NPM_TOKEN"];
    else process.env["NPM_TOKEN"] = before.token;
  }
});

test("uvx installs the pinned Python package into a relocatable venv and returns its local console script", async () => {
  const scratch = temp("acp-registry-uv-");
  const runner = await packageManager(scratch);
  await runner.configure("1.2.3");
  const row = agent("python", { uvx: { package: "fast-agent@1.2.3", args: ["-x"], env: { AGENT_MODEL: "native" } } });
  const worker = { ...host, uv: runner.manager, python: "python3" };
  const f = source([row], worker);
  const installed = await f.registry.install(join(scratch, "data"), row.id, row.version);
  expect(installed.launchArgs).toEqual(["-x"]);
  expect(installed.env).toEqual([{ name: "AGENT_MODEL", value: "native" }]);
  expect(basename(installed.executablePath)).toBe(process.platform === "win32" ? "fast-agent.exe" : "fast-agent");
  expect(await Bun.file(installed.executablePath).exists()).toBe(true);
  const calls = await runner.calls();
  expect(calls).toHaveLength(3);
  expect(calls[0]?.args).toContain("--relocatable");
  expect(calls[1]?.args.at(-1)).toBe("fast-agent==1.2.3");
  expect(calls[1]?.args).toContain("https://pypi.org/simple");
  expect(calls[2]?.args.slice(0, 2)).toEqual(["pip", "show"]);
});

const systemNpm = Bun.which(process.platform === "win32" ? "npm.cmd" : "npm");

test.skipIf(!systemNpm || !Bun.which("node"))(
  "a project-scoped npm install runs the selected package's postinstall and its published bin",
  async () => {
    const name = "registry-stdio-fixture";
    const version = "1.2.3";
    const pkg = { name, version, bin: { "acp-fixture": "cli.cjs" }, scripts: { postinstall: "node build.cjs" } };

    const archive = await new Bun.Archive(
      {
        "package/package.json": JSON.stringify(pkg),
        "package/build.cjs":
          'require("node:fs").writeFileSync("built.json", JSON.stringify(process.argv[1].endsWith("build.cjs")));',
        "package/cli.cjs":
          '#!/usr/bin/env node\nconsole.log(require("./built.json"), process.argv.slice(2).join(" "));',
      },
      { compress: "gzip" },
    ).bytes();

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === "/fixture.tgz") return new Response(archive);

        const dist = {
          tarball: new URL("/fixture.tgz", request.url).href,
          integrity: `sha512-${createHash("sha512").update(archive).digest("base64")}`,
        };

        return Response.json({ name, "dist-tags": { latest: version }, versions: { [version]: { ...pkg, dist } } });
      },
    });

    try {
      const scratch = temp("acp-registry-real-npm-");
      const windows = process.platform === "win32";
      const manager = join(scratch, windows ? "test-npm.cmd" : "test-npm");
      // Only replace the network endpoint. npm still parses the production install flags and project configuration.
      const registry = `--registry=${server.url.href}`;
      await writeFile(
        manager,
        windows
          ? `@echo off\r\ncall "${systemNpm}" %* "${registry}"\r\n`
          : `#!/bin/sh\nexec "${systemNpm}" "$@" "${registry}"\n`,
        { mode: 0o700 },
      );
      const row = agent("fixture", { npx: { package: name, args: ["--acp"] } });
      const f = source([row], { ...host, npm: manager });
      const installed = await f.registry.install(join(scratch, "data"), row.id, version);
      const result = await runProcess({ argv: [installed.executablePath, ...installed.launchArgs] }, { kind: "probe" });
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("true --acp");
    } finally {
      await server.stop(true);
    }
  },
  30_000,
);

test("latest checks the exact ID beyond the first page and refreshes the worker's compatible release", async () => {
  const entries = Array.from({ length: 100 }, (_, i) => agent(`fixture${i}`, binary(asset)));
  entries.push(agent("tail", binary(asset)));
  // A reserved ID in the official index cannot substitute for a curated distribution missing on this worker.
  entries.push(agent("pi", binary(asset)));
  const f = source(entries);
  expect(await f.registry.list("")).toHaveLength(100);
  entries[100] = agent("tail", binary(asset), "2.0.0");
  expect(await f.registry.latest("tail")).toBe("2.0.0");
  entries[100] = agent("tail", { binary: { "linux-aarch64": { archive: asset, cmd: "agent" } } }, "3.0.0");
  await expect(f.registry.latest("tail")).rejects.toThrow("supported distribution");
  expect(await f.registry.list("pi")).toEqual([]);
});

async function published(version: string, fields: { args?: string[]; env?: Record<string, string> } = {}) {
  const url = `${asset}/${version}.tgz`;

  const bytes = await new Bun.Archive(
    { [archivedCommand]: version, "notice.txt": "sibling file" },
    { compress: "gzip" },
  ).bytes();

  const row = agent("managed", binary(url, archivedCommand, { sha256: sha(bytes), ...fields }), version);

  return { row, url, bytes };
}

test("an update survives restart, preserves profile arguments and scopes activation to the original executable", async () => {
  const dir = temp("acp-registry-activation-");
  const releases = await Promise.all([published("1.0.0"), published("1.1.0"), published("2.0.0")]);
  const [first, second, third] = releases;
  const rows = [first.row];
  const f = source(rows);

  for (const release of releases) f.files.set(release.url, release.bytes);
  const a = await f.registry.install(dir, "managed", "1.0.0");
  rows[0] = second.row;
  const b = await f.registry.install(dir, "managed", "1.1.0");
  await f.registry.update(dir, a.executablePath, "1.1.0");
  expect(inspectManagedAcp(dir, a.executablePath)).toEqual({
    agentId: "managed",
    version: "1.1.0",
    executablePath: b.executablePath,
  });
  // B was also selected as an independent binding. Updating B must not chain A to the latest update of B.
  rows[0] = third.row;
  const restart = new AcpRegistry(f.open, () => host);
  await restart.update(dir, b.executablePath, "2.0.0");
  const c = inspectManagedAcp(dir, b.executablePath)!;
  expect(await readFile(c.executablePath, "utf8")).toBe("2.0.0");
  expect(await readFile(a.executablePath, "utf8")).toBe("1.0.0");

  const profiles = [
    { id: "primary", args: ["acp", "--owner-argument", "separate value"], model: "first model" },
    { id: "duplicate", args: ["acp", "--offline"], model: "second model" },
  ];

  const configs = profiles.map(({ id, args, model }): ProviderProfileConfig => ({
    id,
    kind: "native",
    providers: ["acp"],
    env: [{ name: "TEAM_MODEL", value: model }],
    runtime: { executablePath: a.executablePath, launchArgs: args },
  }));

  const statuses = resolveProfiles(configs, ["acp"]).map((status) =>
    inspectAcpProfile(status, { enabled: true, linkDeviceLogin: true }, "", dir),
  );

  for (const profile of profiles) {
    const status = statuses.find((item) => item.config.id === profile.id)!;
    expect(status.version).toBe("1.1.0");
    expect(status.config.runtime?.executablePath).toBe(a.executablePath);
    expect(status.resolved?.runtime).toMatchObject({ executablePath: b.executablePath, launchArgs: profile.args });
    expect(status.resolved?.env).toEqual({ TEAM_MODEL: profile.model });
  }

  const previousRequests = f.requests.length;
  await restart.update(dir, a.executablePath, "1.1.0");
  await expect(restart.update(dir, a.executablePath, "1.0.0")).rejects.toThrow("newer or incompatible");
  expect(f.requests).toHaveLength(previousRequests);
  const sibling = join(dirname(a.executablePath), "notice.txt");
  expect(inspectManagedAcp(dir, sibling)).toBeUndefined();
  await expect(restart.update(dir, sibling, "2.0.0")).rejects.toThrow("original executable");
});

test("the original active release remains usable after incompatible argv, env, or a failed download", async () => {
  const dir = temp("acp-registry-compatible-");
  const first = await published("1.0.0", { env: { DEFAULT_MODE: "first" } });
  const rows = [first.row];
  const f = source(rows);
  f.files.set(first.url, first.bytes);
  const { executablePath } = await f.registry.install(dir, "managed", "1.0.0");

  for (const fields of [{ args: ["serve"], env: { DEFAULT_MODE: "first" } }, { env: { DEFAULT_MODE: "second" } }]) {
    const next = await published("2.0.0", fields);
    rows[0] = next.row;
    await expect(f.registry.update(dir, executablePath, "2.0.0")).rejects.toThrow(
      "changes its launch arguments or environment",
    );
    expect(f.requests).not.toContain(next.url);
  }

  const compatible = await published("2.0.0", { env: { DEFAULT_MODE: "first" } });
  rows[0] = compatible.row;
  f.files.set(compatible.url, Buffer.from("truncated download"));
  await expect(f.registry.update(dir, executablePath, "2.0.0")).rejects.toThrow("SHA-256");
  expect(inspectManagedAcp(dir, executablePath)).toEqual({ agentId: "managed", version: "1.0.0", executablePath });
  f.files.set(compatible.url, compatible.bytes);
  await f.registry.update(dir, executablePath, "2.0.0");
  expect(inspectManagedAcp(dir, executablePath)?.version).toBe("2.0.0");
});

test("older command-only receipts require matching the original distribution before adoption", async () => {
  const dir = temp("acp-registry-legacy-");
  const first = await published("1.0.0");
  const next = await published("2.0.0");
  const rows = [first.row];
  const f = source(rows);
  f.files.set(first.url, first.bytes);
  f.files.set(next.url, next.bytes);
  const { executablePath } = await f.registry.install(dir, "managed", "1.0.0");
  const marker = join(dirname(dirname(executablePath)), "entry.json");
  await writeFile(marker, JSON.stringify({ command: archivedCommand }));
  rows[0] = next.row;
  const sha = "f".repeat(40);
  const historyUrl = new URL("https://api.github.com/repos/agentclientprotocol/registry/commits");
  historyUrl.search = new URLSearchParams({
    path: "managed/agent.json",
    until: (await stat(marker)).mtime.toISOString(),
    per_page: "5",
  }).toString();
  await expect(f.registry.update(dir, executablePath, "2.0.0")).rejects.toThrow("Retry the update");
  expect(inspectManagedAcp(dir, executablePath)?.version).toBe("1.0.0");
  f.files.set(historyUrl.href, Buffer.from(JSON.stringify([{ sha }])));
  const raw = `https://raw.githubusercontent.com/agentclientprotocol/registry/${sha}/managed/agent.json`;
  f.files.set(raw, Buffer.from(JSON.stringify(agent("managed", binary(asset, archivedCommand), "1.0.0"))));
  await expect(f.registry.update(dir, executablePath, "2.0.0")).rejects.toThrow(
    "verify the original ACP launch defaults",
  );
  expect(f.requests).not.toContain(next.url);
  expect(inspectManagedAcp(dir, executablePath)?.version).toBe("1.0.0");
  f.files.set(raw, Buffer.from(JSON.stringify(first.row)));
  await f.registry.update(dir, executablePath, "2.0.0");
  expect(inspectManagedAcp(dir, executablePath)?.version).toBe("2.0.0");
  const active = inspectManagedAcp(dir, executablePath)!;
  await rm(active.executablePath);
  expect(inspectManagedAcp(dir, executablePath)).toBeUndefined();

  const [profile] = resolveProfiles(
    [{ id: "pinned", kind: "native", providers: ["acp"], runtime: { executablePath } }],
    ["acp"],
  );

  const broken = inspectAcpProfile(profile!, { enabled: true, linkDeviceLogin: true }, "", dir);
  expect(broken.problem).toContain("verify the active ACP installation");
  expect(broken.resolved).toBeUndefined();
  // Losing the original receipt must also stop adoption of this saved path.
  await rm(marker);
  expect(inspectManagedAcp(dir, executablePath)).toBeUndefined();
});

test("a canceled or late competing update cannot roll back a newer active binary", async () => {
  const dir = temp("acp-registry-racing-updates-");
  const one = await published("1.0.0");
  const two = await published("2.0.0");
  const three = await published("3.0.0");
  const entries = [one.row];
  const f = source(entries);

  for (const release of [one, two, three]) f.files.set(release.url, release.bytes);
  const { executablePath } = await f.registry.install(dir, "managed", "1.0.0");
  entries[0] = two.row;

  const delay = (signal: AbortSignal, entered: () => void, resume: Promise<void>) => {
    const open: RegistryDownload = async (url, request) => {
      if (url === two.url) {
        entered();
        await resume;
        signal.throwIfAborted();
      }

      return f.open(url, request);
    };

    return new AcpRegistry(open, () => host);
  };

  const stopped = new AbortController();
  const starting = Promise.withResolvers<void>();
  const waiting = Promise.withResolvers<void>();

  const interrupted = delay(stopped.signal, starting.resolve, waiting.promise).update(
    dir,
    executablePath,
    "2.0.0",
    stopped.signal,
  );

  await starting.promise;
  stopped.abort();
  waiting.resolve();
  await expect(interrupted).rejects.toThrow("interrupted");
  expect(inspectManagedAcp(dir, executablePath)?.version).toBe("1.0.0");

  const reporting = Promise.withResolvers<void>();
  const finishing = Promise.withResolvers<void>();

  const older = delay(new AbortController().signal, reporting.resolve, finishing.promise).update(
    dir,
    executablePath,
    "2.0.0",
  );

  await reporting.promise;
  entries[0] = three.row;

  try {
    await f.registry.update(dir, executablePath, "3.0.0");
  } finally {
    finishing.resolve();
  }

  await expect(older).rejects.toThrow("newer or incompatible");
  expect(inspectManagedAcp(dir, executablePath)?.version).toBe("3.0.0");
});

test.skipIf(!local.bzip2)(
  "Goose-style bzip2 distributions use the same validated tar extraction and keep sibling files",
  async () => {
    const tar = await new Bun.Archive({
      [`release/${archivedCommand}`]: "Goose executable",
      "release/notice.txt": "release data",
    }).bytes();

    const packed = Bun.spawnSync([local.bzip2!, "-c"], { stdin: tar, env: {} });
    expect(packed.exitCode).toBe(0);
    const url = asset + ".tar.bz2";
    const row = agent("goose", binary(url, archivedCommand, { sha256: sha(packed.stdout) }));
    const f = source([row], { ...host, bzip2: local.bzip2! });
    f.files.set(url, packed.stdout);
    expect((await f.registry.list("goose")).map((entry) => entry.id)).toEqual(["goose"]);
    const { executablePath } = await f.registry.install(temp("acp-registry-goose-"), "goose", row.version);
    expect(await readFile(executablePath, "utf8")).toBe("Goose executable");
    expect(await readFile(join(dirname(executablePath), "notice.txt"), "utf8")).toBe("release data");
  },
);

test.skipIf(process.platform === "win32")(
  "managed discovery rejects aliased paths, substituted receipts, and commands that escape their payload",
  async () => {
    const dir = temp("acp-registry-resource-");
    const release = await published("1.0.0");
    const f = source([release.row]);
    f.files.set(release.url, release.bytes);
    const { executablePath } = await f.registry.install(dir, "managed", "1.0.0");
    const alias = join(dir, "owner-agent");
    await symlink(executablePath, alias);
    expect(inspectManagedAcp(dir, alias)).toBeUndefined();
    const marker = join(dirname(dirname(executablePath)), "entry.json");
    const outside = join(dir, "external-receipt");
    await rename(marker, outside);
    await symlink(outside, marker);
    expect(inspectManagedAcp(dir, executablePath)).toBeUndefined();
    await rm(marker);
    await rename(outside, marker);
    await rm(executablePath);
    await symlink(process.execPath, executablePath);
    expect(inspectManagedAcp(dir, executablePath)).toBeUndefined();
  },
);

test("an unavailable official index leaves Pi discoverable and selecting its stale engine cannot install a different pair", async () => {
  const { files, open } = source([]);
  const adapter = "@openma/pi-acp";
  const engine = "@earendil-works/pi-coding-agent";
  files.set(
    "https://registry.npmjs.org/@openma%2fpi-acp/latest",
    Buffer.from(
      JSON.stringify({
        name: adapter,
        version: "1.0.0",
        peerDependencies: { [engine]: "^2.0.0" },
      }),
    ),
  );

  const publishEngine = (version: string) =>
    files.set(
      "https://registry.npmjs.org/@earendil-works%2fpi-coding-agent",
      Buffer.from(
        JSON.stringify({
          name: engine,
          "dist-tags": { latest: version },
          versions: { [version]: { name: engine, version } },
        }),
      ),
    );

  publishEngine("2.0.0");

  const noOfficial: RegistryDownload = async (url, signal) => {
    if (url === registryUrl) throw new Error("fixture outage");

    return open(url, signal);
  };

  const registry = new AcpRegistry(noOfficial, () => ({ ...host, npm: "npm" }));
  const [available] = await registry.list("OpenMA");
  expect(available).toMatchObject({ id: "pi", version: "1.0.0+pi.2.0.0" });
  publishEngine("2.0.1");
  const dir = temp("acp-registry-curated-pin-");
  await expect(registry.install(dir, "pi", "1.0.0+pi.2.0.0")).rejects.toThrow("no longer in the ACP Registry");
  expect(await registry.latest("pi")).toBe("1.0.0+pi.2.0.1");
  const withoutNpm = new AcpRegistry(open, () => host);
  expect(await withoutNpm.latest("pi")).toBe("1.0.0+pi.2.0.1");
  expect(await withoutNpm.list("OpenMA")).toEqual([]);
  await expect(withoutNpm.install(dir, "pi", "1.0.0+pi.2.0.1")).rejects.toThrow("Install Node.js and npm");
  expect(await readdir(dir)).toEqual([]);
});
