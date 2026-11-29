import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runProcess } from "@canopy/process-governor";
import { z } from "zod";
import { safeAcpPath } from "../cli-tools/acp-executable.ts";
import { ACP_REGISTRY_INSTALL_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { installedFile } from "./files.ts";
import { RegistryError, relativeFile, type Distribution, type RegistryHost } from "./manifest.ts";
import { piAdapter, piEngine } from "./curated.ts";
import { piLauncher, preparePiLauncher } from "./curated-pi-launcher.ts";

export function packageEnvironment(scratch: string) {
  // Package managers also load credentials from home, user/global configuration, netrc and OS data directories.
  const env: NodeJS.ProcessEnv = {};

  for (const key of [
    "PATHEXT",
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "OS",
    "LANG",
    "VOLTA_HOME",
    "NVM_BIN",
    "MISE_DATA_DIR",
    "ASDF_DATA_DIR",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }

  return {
    ...env,
    PATH: safeAcpPath(process.env["PATH"] ?? process.env["Path"]),
    CI: "1",
    HOME: scratch,
    USERPROFILE: scratch,
    APPDATA: scratch,
    LOCALAPPDATA: scratch,
    XDG_CONFIG_HOME: scratch,
    XDG_DATA_HOME: scratch,
    XDG_CACHE_HOME: scratch,
    TMPDIR: scratch,
    TMP: scratch,
    TEMP: scratch,
    NPM_CONFIG_USERCONFIG: join(scratch, "user.npmrc"),
    NPM_CONFIG_GLOBALCONFIG: join(scratch, "global.npmrc"),
    NPM_CONFIG_CACHE: join(scratch, "npm-cache"),
    NPM_CONFIG_UPDATE_NOTIFIER: "false",
    UV_CACHE_DIR: join(scratch, "uv-cache"),
    UV_NO_CONFIG: "1",
    UV_KEYRING_PROVIDER: "disabled",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(scratch, "gitconfig"),
    GIT_TERMINAL_PROMPT: "0",
  };
}

async function npmCommand(directory: string, name: string, version: string, requiredBin?: string) {
  const moduleDir = join(directory, "node_modules", name);
  const path = join(moduleDir, "package.json");
  const info = await installedFile(directory, path);

  if (info.size > 1024 * 1024) throw new RegistryError("The installed npm package metadata is too large.");
  const shortName = name.split("/").at(-1)!;

  const manifest = z.object({
    name: z.literal(name),
    version: z.literal(version),
    bin: z.union([z.string().transform((path) => ({ [shortName]: path })), z.record(z.string(), z.string())]),
  });

  const result = manifest.safeParse(await Bun.file(path).json());

  if (!result.success) throw new RegistryError("The npm installation did not contain the selected package version.");
  const bins = result.data.bin;
  // Match npm exec's selection, including scoped packages, single-bin aliases and multiple named commands.
  const command = requiredBin ?? (new Set(Object.values(bins)).size === 1 ? Object.keys(bins)[0] : shortName);

  const entry = command && relativeFile(bins[command] ?? "");

  if (!command || !/^[a-z\d][\w.-]*$/i.test(command) || !relativeFile(command) || !entry)
    throw new RegistryError("The npm package has no unambiguous local executable.");

  // On Windows the .cmd launcher is a regular file even when its actual bin target is missing.
  await installedFile(directory, join(moduleDir, entry));

  return `node_modules/.bin/${command}${process.platform === "win32" ? ".cmd" : ""}`;
}

export async function installPackage(
  dist: Exclude<Distribution, { kind: "binary" }>,
  version: string,
  directory: string,
  scratch: string,
  host: RegistryHost,
  signal: AbortSignal,
) {
  const env = packageEnvironment(scratch);

  const run = async (argv: string[]) => {
    signal.throwIfAborted();

    const result = await runProcess(
      { argv, cwd: directory, env, signal, timeoutMs: ACP_REGISTRY_INSTALL_TIMEOUT_MS, maxBytes: 2 * 1024 * 1024 },
      { kind: "install", maxQueueMs: ACP_REGISTRY_INSTALL_TIMEOUT_MS },
    );

    if (result.code !== 0)
      throw new RegistryError(
        `The ${dist.kind === "uvx" ? "uv" : "npm"} installation failed. Check the package and runtime compatibility on this worker.`,
      );

    return result.stdout;
  };

  if ((dist.kind === "npx" || dist.kind === "pi") && host.npm) {
    const name = dist.kind === "pi" ? piAdapter : dist.name;
    const packageVersion = dist.kind === "pi" ? dist.adapter : version;
    const specs = [`${name}@${packageVersion}`];

    if (dist.kind === "pi") specs.push(`${piEngine}@${dist.engine}`);
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({ private: true, allowScripts: Object.fromEntries(specs.map((spec) => [spec, true])) }),
      { flag: "wx", mode: 0o600 },
    );
    await run([
      host.npm,
      "install",
      "--prefix",
      directory,
      "--registry=https://registry.npmjs.org/",
      "--no-audit",
      "--no-fund",
      "--no-save",
      "--package-lock=false",
      "--include=optional",
      ...(dist.kind === "pi"
        ? ["--engine-strict", "--strict-peer-deps", "--install-links", await preparePiLauncher(scratch)]
        : []),
      ...specs,
    ]);

    if (dist.kind === "pi") {
      await npmCommand(directory, piEngine, dist.engine);
      await npmCommand(directory, piAdapter, dist.adapter, "openma-pi-acp");

      return npmCommand(directory, piLauncher, "1.0.0");
    }

    return npmCommand(directory, name, packageVersion);
  }

  if (dist.kind !== "uvx" || !host.uv || !host.python)
    throw new RegistryError("The selected ACP package manager is unavailable on this worker.");
  // uv writes relative launchers in a relocatable venv. Its base Python must survive the temporary install home.
  const windows = process.platform === "win32";
  const bin = windows ? "Scripts" : "bin";
  const python = join(directory, "venv", bin, windows ? "python.exe" : "python");
  await run([
    host.uv,
    "venv",
    "--relocatable",
    "--no-project",
    "--no-config",
    "--no-python-downloads",
    "--python",
    host.python,
    join(directory, "venv"),
  ]);
  await run([
    host.uv,
    "pip",
    "install",
    "--python",
    python,
    "--no-config",
    "--index-url",
    "https://pypi.org/simple",
    "--keyring-provider",
    "disabled",
    `${dist.name}==${version}`,
  ]);
  const info = await run([host.uv, "pip", "show", "--python", python, "--no-config", dist.name]);

  if (info.match(/^Version:\s*(\S+)/m)?.[1] !== version)
    throw new RegistryError("The Python installation did not contain the selected package version.");
  const command = dist.name.toLowerCase().replace(/[-_.]+/g, "-");

  return `venv/${bin}/${command}${windows ? ".exe" : ""}`;
}
