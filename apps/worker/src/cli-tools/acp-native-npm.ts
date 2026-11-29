import { accessSync, constants, realpathSync } from "node:fs";
import { access, lstat, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { CliInstallMethod } from "@canopy/contracts";
import { ACP_REGISTRY_INSTALL_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { parsePiAcpVersion, isAcpUpdate } from "@canopy/domain/acp-agent-versions";
import { runProcess } from "@canopy/process-governor";
import { z } from "zod";
import { piAdapter, piEngine } from "../acp-registry/curated.ts";
import { openDownload, type RegistryDownload } from "../acp-registry/download.ts";
import { packageEnvironment } from "../acp-registry/packages.ts";
import { relativeFile } from "../acp-registry/manifest.ts";
import type { NativeAcpRegistry, NativeAcpTool } from "./acp-native.ts";
import type { CliProbe } from "./discovery.ts";
import { latestNpm, publisherJson, releaseVersion } from "./publisher-metadata.ts";

export const presetNpmPackages = new Map<string, readonly string[]>([
  ["opencode", ["opencode-ai", "@opencode/cli"]],
  ["github-copilot-cli", ["@github/copilot"]],
  ["qwen-code", ["@qwen-code/qwen-code"]],
  ["pi", [piAdapter]],
  ["oh-my-pi", ["@oh-my-pi/pi-coding-agent"]],
  ["gemini", ["@google/gemini-cli"]],
  ["cline", ["cline"]],
  ["kilo", ["@kilocode/cli"]],
  ["kimi-code", ["@moonshot-ai/kimi-code"]],
  ["factory-droid", ["droid", "@factory/cli"]],
]);

const identifier = z.object({
  name: z.string(),
  version: releaseVersion,
  peerDependencies: z.record(z.string(), z.string()).optional(),
});

const manifest = z.union([
  identifier.extend({ bin: z.record(z.string(), z.string()) }),
  identifier
    .extend({ bin: z.string() })
    .transform(({ bin, ...pkg }) => ({ ...pkg, bin: { [pkg.name.split("/").at(-1)!]: bin } })),
]);

type Global = {
  method: CliInstallMethod.NPM | CliInstallMethod.BUN;
  prefix: string;
  modules: string;
  bin: string;
};

// npm's cmd-shim package emits either a direct executable call or its standard Node launcher.
function npmCmdShim(text: string, name: string, entry: string) {
  if (!/^[\w@./-]+$/.test(entry)) return false;
  const target = `"%dp0%\\node_modules\\${name.replaceAll("/", "\\")}\\${entry.replaceAll("/", "\\")}" %*`;

  const head = [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    "CALL :find_dp0",
  ];

  const node = [
    'IF EXIST "%dp0%\\node.exe" (',
    'SET "_prog=%dp0%\\node.exe"',
    ") ELSE (",
    'SET "_prog=node"',
    "SET PATHEXT=%PATHEXT:;.JS;=;%",
    ")",
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" ${target}`,
  ];

  const normalized = text
    .split(/\r?\n/)
    .map((line) => line.trim().replaceAll(/ +/g, " "))
    .filter(Boolean)
    .join("\n");

  return normalized === [...head, target].join("\n") || normalized === [...head, ...node].join("\n");
}

/** Version-manager shims can intercept a global install and select their own inventory despite npm's --prefix. */
function directManager(name: string, bin: string, probe: CliProbe) {
  const filename = probe.platform === "win32" ? (name === "npm" ? "npm.cmd" : "bun.exe") : name;

  const direct = (path: string | null): path is string => {
    if (!path || !isAbsolute(path) || basename(path).toLowerCase() !== filename) return false;

    try {
      accessSync(path, constants.X_OK);
      const resolved = realpathSync(path).replaceAll("\\", "/");

      return (
        !/(?:^|\/)(?:shims\/|(?:volta-shim|mise|asdf)(?:\.exe)?$)/i.test(resolved) &&
        !path.replaceAll("\\", "/").includes("/shims/")
      );
    } catch {
      return false;
    }
  };

  return (
    [join(bin, filename), probe.which(filename)].find(direct) ??
    probe
      .locate(name)
      .filter((location) => !location.broken)
      .map((location) => location.path)
      .find(direct) ??
    null
  );
}

function globalLocations(exe: string, probe: CliProbe): Global[] {
  const bin = dirname(exe);
  const windows = probe.platform === "win32";
  const prefix = windows ? bin : dirname(bin);
  const bun = probe.env?.["BUN_INSTALL"] || join(probe.home, ".bun");
  const bunBin = probe.env?.["BUN_INSTALL_BIN"] || join(bun, "bin");
  const global = probe.env?.["BUN_INSTALL_GLOBAL_DIR"] || join(bun, "install", "global");
  const result: Global[] = [];

  if (!relative(bin, bunBin) && isAbsolute(global))
    result.push({
      method: CliInstallMethod.BUN,
      prefix: global,
      modules: join(global, "node_modules"),
      bin,
    });

  if (windows || basename(bin) === "bin")
    result.push({
      method: CliInstallMethod.NPM,
      prefix,
      modules: join(windows ? prefix : join(prefix, "lib"), "node_modules"),
      bin,
    });

  return result;
}

/** Check the selected launcher against the installed package's declared bin. Reject npm link and project copies. */
async function installedPackage(where: Global, name: string, command: string, exe: string) {
  try {
    const directory = join(where.modules, name);

    if (!(await lstat(directory)).isDirectory()) return;
    const root = await realpath(directory);
    const prefix = await realpath(where.prefix);
    const expected = join(prefix, relative(where.prefix, directory));

    if (relative(expected, root)) return;
    const file = join(directory, "package.json");
    const info = await lstat(file, { bigint: true });

    if (!info.isFile() || info.size > 1024n ** 2n) return;
    const data = manifest.safeParse(JSON.parse(await readFile(file, "utf8")));

    if (!data.success || data.data.name !== name) return;
    const entry = relativeFile(data.data.bin[command] ?? "");

    if (!entry) return;
    const target = await realpath(join(root, entry));

    if (!relativeFile(relative(root, target).split(/[\\/]/).join("/"))) return;
    const actual = await realpath(exe);
    const binInfo = await stat(target, { bigint: true });
    const selected = await stat(actual, { bigint: true });

    if (!binInfo.isFile() || !selected.isFile()) return;

    if (relative(actual, target) && !(binInfo.ino && binInfo.ino === selected.ino && binInfo.dev === selected.dev)) {
      if (!exe.toLowerCase().endsWith(".cmd") || where.method !== CliInstallMethod.NPM || selected.size > 4096n) return;

      if (!npmCmdShim(await readFile(exe, "utf8"), name, entry)) return;
    }

    return {
      version: data.data.version,
      piPeer: name === piAdapter ? data.data.peerDependencies?.[piEngine] : undefined,
      prefix,
      root,
      revision: [
        root,
        info.ctimeNs,
        data.data.version,
        binInfo.dev,
        binInfo.ino,
        binInfo.size,
        binInfo.ctimeNs,
        selected.ctimeNs,
      ].join("/"),
    };
  } catch {
    return undefined;
  }
}

async function nativePackages(where: Global, name: string, command: string, exe: string, piDir?: string) {
  const adapter = await installedPackage(where, name, command, exe);

  if (!adapter) return;

  if (!adapter.piPeer || !piDir) return adapter;

  const engine = await installedPackage(
    where,
    piEngine,
    "pi",
    join(where.bin, process.platform === "win32" ? "pi.cmd" : "pi"),
  );

  if (!engine || !isAbsolute(piDir) || (await realpath(piDir).catch(() => undefined)) !== engine.root) return adapter;

  return {
    piPeer: adapter.piPeer,
    prefix: adapter.prefix,
    root: adapter.root,
    version: `${adapter.version}+pi.${engine.version}`,
    revision: `${adapter.revision}/${engine.revision}`,
  };
}

// Without a pinned engine OpenMA can use a different Pi in each project on this worker.
async function checkAdapterRange(version: string, installed: string, open: RegistryDownload, signal: AbortSignal) {
  const release = await publisherJson(
    `https://registry.npmjs.org/@openma%2fpi-acp/${version}`,
    identifier.extend({ name: z.literal(piAdapter), version: z.literal(version) }),
    signal,
    256 * 1024,
    open,
  );

  if (release.peerDependencies?.[piEngine] !== installed)
    throw new Error(
      "This OpenMA release changes its supported Pi versions. Select the global Pi engine with PI_ACP_PI_PACKAGE_DIR or update the adapter manually.",
    );
}

async function updatePackages(
  where: Global,
  manager: string,
  names: string[],
  adapterOnly: boolean,
  signal: AbortSignal,
) {
  const scratch = await mkdtemp(join(tmpdir(), "canopy-acp-npm-"));

  try {
    const env = packageEnvironment(scratch);
    const npm = where.method === CliInstallMethod.NPM;

    const args = npm
      ? [
          "install",
          "--global",
          "--prefix",
          where.prefix,
          "--no-audit",
          "--no-fund",
          ...(adapterOnly ? ["--legacy-peer-deps"] : []),
        ]
      : ["add", "--global", ...(adapterOnly ? ["--omit=peer"] : [])];

    const result = await runProcess(
      {
        argv: [manager, ...args, "--registry=https://registry.npmjs.org/", ...names],
        cwd: scratch,
        env: { ...env, ...(!npm && { BUN_INSTALL_GLOBAL_DIR: where.prefix, BUN_INSTALL_BIN: where.bin }) },
        signal,
        timeoutMs: ACP_REGISTRY_INSTALL_TIMEOUT_MS,
        maxBytes: 2 * 1024 * 1024,
      },
      { kind: "install", maxQueueMs: ACP_REGISTRY_INSTALL_TIMEOUT_MS, signal },
    );

    if (result.code !== 0) throw new Error("The package manager could not update the selected global installation.");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function nativeNpmTool(
  id: string,
  command: string,
  exe: string,
  probe: CliProbe,
  registry: NativeAcpRegistry,
  piDir?: string,
): Promise<NativeAcpTool | undefined> {
  const names = presetNpmPackages.get(id);
  const open = registry.open ?? openDownload;

  if (!names) return;

  for (const where of globalLocations(exe, probe))
    for (const name of names) {
      const inspect = () => nativePackages(where, name, command, exe, piDir);
      const installed = await inspect();

      if (!installed) continue;
      const pair = id === "pi" && parsePiAcpVersion(installed.version);

      const latest = (signal: AbortSignal) => (pair ? registry.latest(id, signal) : latestNpm(name, signal, open));

      const tool: NativeAcpTool = {
        method: where.method,
        packageName: name,
        packageRoot: installed.root,
        version: installed.version,
        latest,
      };

      if (id === "pi" && !installed.piPeer)
        return {
          ...tool,
          detail: "Check which Pi engine this OpenMA release loads and update the adapter and engine together.",
        };

      if (id === "pi" && !pair)
        tool.detail = "Updates the OpenMA adapter. Update the Pi engine in the installation selected by the adapter.";

      const binary = where.method === CliInstallMethod.NPM ? "npm" : "bun";
      const launcher = directManager(binary, where.bin, probe);

      if (!launcher)
        return {
          ...tool,
          detail: `Make the ${binary} executable from a local installation available to the worker to update this package.`,
        };
      const manager = await realpath(launcher).catch(() => undefined);

      if (!manager) return { ...tool, detail: "Check the path to this installation’s package manager." };

      const writable = await Promise.all(
        [where.bin, where.modules].map((path) =>
          access(path, constants.W_OK).then(
            () => true,
            () => false,
          ),
        ),
      );

      if (!writable.every(Boolean))
        return { ...tool, detail: "Update the global installation as the user who owns its directory." };

      return {
        ...tool,
        resource: where.method === CliInstallMethod.BUN ? "bun:global" : `prefix:${installed.prefix}`,
        update: async (version, signal, onLines) => {
          if (!isAcpUpdate(id, installed.version, version))
            throw new Error("Choose a newer release of the installed package.");
          const parts = pair && parsePiAcpVersion(version);

          if (pair && (!parts || (await latest(signal)) !== version))
            throw new Error("Check for a compatible Pi and OpenMA release again.");

          if (!parts && installed.piPeer) await checkAdapterRange(version, installed.piPeer, open, signal);

          if (
            (await inspect())?.revision !== installed.revision ||
            (await realpath(launcher).catch(() => undefined)) !== manager
          )
            throw new Error("The selected package installation changed. Check for updates again.");
          onLines(["Updating the selected global installation."]);
          await updatePackages(
            where,
            launcher,
            parts ? [`${piAdapter}@${parts.adapter}`, `${piEngine}@${parts.engine}`] : [`${name}@${version}`],
            name === piAdapter && !parts,
            signal,
          );

          if ((await inspect())?.version !== version)
            throw new Error("The selected executable did not reach the requested package version.");
        },
      };
    }

  return undefined;
}
