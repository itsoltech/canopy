import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import {
  bunNotices,
  fileNotice,
  installedNotice,
  licenseAsset,
  mergeNotices,
  noticesText,
  readNotices,
  bunRuntimeNotice,
} from "../../../scripts/open-source-licenses.ts";
import { sqliteReadWorkerPlugin } from "../../../scripts/sqlite-read-worker.ts";
import { discordVoiceBundle } from "../../../scripts/build-binaries.ts";
import { noAgentClis } from "../../../scripts/agent-clis.ts";
import { buildMacSqlite, isMacSqliteTarget, macSqlitePlugin, sqliteNotice } from "../../../scripts/macos-sqlite.ts";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { bundleSchema } from "./bundle-schema.ts";
import { isString, serviceEnvironment } from "../src/runtime/config.ts";

// SAFETY: This repository-owned CommonJS module exports thinMachOFiles with the signature declared below.
const { thinMachOFiles } = require("./macho.cjs") as { thinMachOFiles(directory: string, arch: string): void };

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const root = resolve(import.meta.dir, "../../..");
const desktop = join(root, "apps/desktop");
const sqliteRuntimeReady = process.env["CANOPY_BUILD_SQLITE_RUNTIME"] !== "0";
const target = process.env["CANOPY_TARGET"] ?? `${process.platform}-${process.arch}`;
const supported = ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64", "win32-x64"];

if (!supported.includes(target)) throw new Error(`Unsupported desktop target: ${target}`);

// Native sharp, electron-builder and dmg need a matching OS/arch runner.
if (target !== `${process.platform}-${process.arch}`)
  throw new Error(`Build ${target} on a matching OS/architecture runner; cross-host native assets are not supported`);

const suffix = process.platform === "win32" ? ".exe" : "";
const runtime = join(desktop, "build/runtime");

const sqlite =
  sqliteRuntimeReady && isMacSqliteTarget(target)
    ? { name: "libcanopy-sqlite.dylib", path: await buildMacSqlite(target) }
    : undefined;

// The packaged SDK is loaded from node_modules at runtime; re-export every name the real module has,
// so a newly used SDK function can't break the desktop bundle.
const claudeSdkExports = Object.keys(await import("@anthropic-ai/claude-agent-sdk")).filter(
  (name) => name !== "default" && /^[A-Za-z_$][\w$]*$/.test(name),
);

const voice = await discordVoiceBundle(target);

const sidecars = {
  controller: "src/controller.ts",
  gateway: "../gateway/src/desktop-sidecar.ts",
  worker: "../worker/src/desktop-sidecar.ts",
};

// SAFETY: The local CommonJS package guard returns the remaining budget in bytes.
const { assertSidecarSize } = require("./package-metrics.cjs") as {
  assertSidecarSize(path: string, size: number, target: string): number;
};

// Invoke the repository script explicitly even when the SDK disables current-directory lookup.
async function buildWindowsInput(output: string) {
  await run(["cmd.exe", "/d", "/c", ".\\build.cmd", output], join(desktop, "native/windows-input"));
}

if (process.argv[2] === "--build-windows-input") {
  const output = process.argv[3];

  if (process.platform !== "win32" || !output)
    throw new Error("Windows input build requires a Windows output directory");
  await buildWindowsInput(output);
  process.exit(0);
}

// Native CI needs only the gateway bundle. Leave any prepared release runtime intact.
if (process.argv.includes("--check-gateway")) {
  const directory = mkdtempSync(join(tmpdir(), "canopy-gateway-size-"));

  try {
    await buildSidecar("gateway", sidecars.gateway, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }

  process.exit(0);
}

rmSync(runtime, { recursive: true, force: true });

mkdirSync(runtime, { recursive: true });

if (sqlite) copyFileSync(sqlite.path, join(runtime, sqlite.name));

async function run(args: string[], cwd = root, env: NodeJS.ProcessEnv = process.env) {
  const child = Bun.spawn(args, { cwd, env, stdio: ["inherit", "inherit", "inherit"] });

  if ((await child.exited) !== 0) throw new Error(`Build command failed: ${args[1] ?? args[0]}`);
}

if (process.platform === "win32") {
  const output = mkdtempSync(join(tmpdir(), "canopy-desktop-input-"));

  try {
    await buildWindowsInput(output);
    const helper = "CanopyDesktopInput.exe";
    copyFileSync(join(output, helper), join(runtime, helper));
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

const desktopLicenses = join(runtime, ".desktop-licenses.json");

await run([process.execPath, "scripts/build-shell.ts"], desktop, {
  ...process.env,
  CANOPY_SHELL_LICENSES: desktopLicenses,
});

copyFileSync(process.execPath, join(runtime, `bun${suffix}`));

chmodSync(join(runtime, `bun${suffix}`), 0o755);

const pgName = target.replace("win32", "windows");
const pgPackage = resolve(dirname(realpathSync(require.resolve(`@embedded-postgres/${pgName}`))), "..");
const pgManifest: JsonValue = JSON.parse(readFileSync(join(pgPackage, "package.json"), "utf8"));
const pgVersion = isJsonObject(pgManifest) ? pgManifest["version"] : undefined;

if (pgVersion !== "18.7.0-beta.19") throw new Error("Unexpected PostgreSQL binary version");

// All JS dependencies are bundled except this self-contained SDK. Copy the exact
// installed files, without a second dependency resolution or workspace sources.
writeFileSync(join(runtime, "package.json"), JSON.stringify({ private: true, type: "module" }));

const sdk = dirname(realpathSync(require.resolve("@anthropic-ai/claude-agent-sdk")));
const sdkDestination = join(runtime, "node_modules/@anthropic-ai/claude-agent-sdk");

mkdirSync(sdkDestination, { recursive: true });

for (const name of ["sdk.mjs", "package.json", "README.md", "LICENSE.md"])
  copyFileSync(join(sdk, name), join(sdkDestination, name));

const externalPackages = [
  `@img/sharp-${target}`,
  ...(process.platform === "win32" ? [] : [`@img/sharp-libvips-${target}`]),
];

for (const name of externalPackages) {
  const source = join(root, "node_modules", name);
  cpSync(source, join(runtime, "node_modules", name), { recursive: true, dereference: false, verbatimSymlinks: true });
}

// Keep the verified PostgreSQL distribution pin available to upgrade an existing local cluster.
const packageName = `@embedded-postgres/${pgName}`;
const version = pgVersion;

// SAFETY: Bun.JSONC.parse produces JSON data; the object and package-entry shapes are checked below.
const lock = Bun.JSONC.parse(readFileSync(join(root, "bun.lock"), "utf8")) as JsonValue;

if (!isJsonObject(lock) || !isJsonObject(lock["packages"])) throw new Error("Invalid bun.lock packages");

const entry = lock["packages"][packageName];
const pinned = Array.isArray(entry) ? entry : undefined;
const integrity = pinned?.at(-1);

if (
  pinned?.[0] !== `${packageName}@${version}` ||
  !isString(integrity) ||
  !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)
)
  throw new Error("PostgreSQL distribution is not pinned with SHA-512 in bun.lock");

writeFileSync(
  join(runtime, "postgres.json"),
  JSON.stringify({ packageName, version, major: Number(version.split(".")[0]), target, integrity }, null, 2),
);

async function buildSidecar(name: string, entry: string, outdir = runtime) {
  const build = await Bun.build({
    entrypoints: [resolve(desktop, entry)],
    metafile: true,
    target: "bun",
    // The one Canopy version (scripts/version.ts) in the sidecars; the web build reads the same variable.
    define: {
      ...(process.env["CANOPY_VERSION"] && {
        "process.env.CANOPY_VERSION": JSON.stringify(process.env["CANOPY_VERSION"]),
      }),
      CANOPY_SQLITE_RUNTIME_READY: String(sqliteRuntimeReady),
    },
    outdir,
    naming: `canopy-${name}.js`,
    minify: { syntax: true, whitespace: true, ...(name === "gateway" && { identifiers: true, keepNames: true }) },
    sourcemap: "none",
    plugins: [
      noAgentClis,
      ...(name === "gateway" ? [bundleSchema, await sqliteReadWorkerPlugin(target), voice.plugin] : []),
      ...(name === "gateway" && sqlite ? [macSqlitePlugin({ kind: "desktop", path: sqlite.name })] : []),
      {
        name: "desktop-native-modules",
        setup(builder) {
          builder.onLoad({ filter: /[/\\]sharp[/\\]dist[/\\]sharp\.[cm]js$/ }, ({ path }) => {
            const nativeDirectory = join(
              dirname(realpathSync(require.resolve(`@img/sharp-${target}/sharp.node`))),
              "lib",
            );

            const bindingFile = readdirSync(nativeDirectory).find((name) => name.endsWith(".node"));

            if (!bindingFile) throw new Error("sharp native binding is missing");

            const native = relative(join(root, "node_modules"), join(nativeDirectory, bindingFile))
              .split("\\")
              .join("/");

            return {
              loader: "js",
              contents: `const {dirname,join}=require('node:path'); const binding={exports:{}}; process.dlopen(binding,join(dirname(process.execPath),'node_modules',${JSON.stringify(native)})); ${path.endsWith("mjs") ? "export default binding.exports;" : "module.exports=binding.exports;"}`,
            };
          });
          builder.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, ({ path }) => ({
            path,
            namespace: "desktop-native",
          }));
          builder.onLoad({ filter: /.*/, namespace: "desktop-native" }, ({ path }) => ({
            loader: "js",
            contents: `import {createRequire} from 'node:module'; import {dirname,join} from 'node:path';
          const load = createRequire(join(dirname(process.execPath), 'package.json'));
          const library = load(join(dirname(process.execPath), 'node_modules', ${JSON.stringify(path === "sharp" ? "sharp/dist/index.cjs" : "@anthropic-ai/claude-agent-sdk/sdk.mjs")}));
          ${path === "sharp" ? "export default library;" : `export const {${claudeSdkExports.join(", ")}} = library;`}`,
          }));
          // Match standalone releases: ssh2 falls back to JS without these optional,
          // host-built addons. Do not accidentally copy a build machine's .node file.
          builder.onLoad({ filter: /[/\\]cpu-features[/\\]lib[/\\]index\.js$/ }, () => ({
            loader: "js",
            contents: 'throw new Error("cpu-features is not bundled");',
          }));
          builder.onResolve({ filter: /sshcrypto\.node$/ }, () => ({
            path: "sshcrypto",
            namespace: "desktop-no-addon",
          }));
          builder.onLoad({ filter: /.*/, namespace: "desktop-no-addon" }, () => ({
            loader: "js",
            contents: 'throw new Error("sshcrypto is not bundled");',
          }));
        },
      },
    ],
  });

  if (!build.success) throw new AggregateError(build.logs, `Sidecar compilation failed: ${name}`);

  if (name === "gateway") {
    const size = statSync(join(outdir, "canopy-gateway.js")).size;
    const remaining = assertSidecarSize("runtime/canopy-gateway.js", size, target);
    console.info(`Desktop gateway on ${target}: ${size} bytes, ${remaining} bytes remaining`);
  }

  return bunNotices(build);
}

const electron = installedNotice("apps/desktop", "electron");

electron.files.push({
  name: "Chromium and Node.js notices",
  text: "See LICENSES.chromium.html included with the Canopy Desktop installation for notices of Chromium and other components distributed with Electron.",
});

const notices = [
  [bunRuntimeNotice()],
  voice.notices,
  readNotices(readFileSync(desktopLicenses, "utf8")),
  [electron, ...externalPackages.map((name) => installedNotice("apps/desktop", name))],
  [installedNotice("apps/desktop", "@anthropic-ai/claude-agent-sdk")],
  [
    {
      name: "PostgreSQL distribution for local database upgrades",
      version: pgVersion,
      license: "PostgreSQL License, MIT, Apache-2.0",
      files: [
        ...fileNotice(pgPackage, ["LICENSE.md"]),
        ...fileNotice(join(desktop, "licenses"), ["PostgreSQL-COPYRIGHT", "Zonky-LICENSE"]),
      ],
    },
  ],
];

if (process.platform === "darwin") notices.push([installedNotice("apps/desktop", "node-api-headers")]);

if (sqlite) notices.push([sqliteNotice]);

for (const [name, entry] of Object.entries(sidecars)) notices.push(await buildSidecar(name, entry));

// Exercise the actual Bun, bundled schema and atomic file publication on the target filesystem.
if (sqliteRuntimeReady) {
  const directory = mkdtempSync(join(tmpdir(), "canopy-desktop-build-"));
  const migrate = [join(runtime, `bun${suffix}`), join(runtime, "canopy-gateway.js"), "migrate"];

  const env = {
    ...serviceEnvironment(),
    CANOPY_GATEWAY_ROLE: "desktop",
    CANOPY_SQLITE_PATH: join(directory, "gateway.sqlite"),
  };

  try {
    for (const command of [migrate, [...migrate, "--sqlite-status"]]) {
      // The desktop sidecar treats EOF as controller shutdown. Keep its pipe open until the CLI exits.
      const probe = Bun.spawn(command, { cwd: directory, env, stdin: "pipe", stdout: "ignore", stderr: "inherit" });

      if ((await probe.exited) !== 0) throw new Error("The bundled gateway could not initialize or reopen SQLite.");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

writeFileSync(desktopLicenses, JSON.stringify(mergeNotices(...notices)));

await run([process.execPath, "run", "build"], join(root, "apps/web"), {
  ...process.env,
  CANOPY_DESKTOP_LICENSES: desktopLicenses,
});

rmSync(desktopLicenses);

cpSync(join(root, "apps/web/build"), join(runtime, "web"), { recursive: true });

// Only the desktop copy resolves adapter-node's assets relative to the runtime.
const adapterConfig = join(runtime, "web/adapter-node.js");
const adapterSource = readFileSync(adapterConfig, "utf8");
const directoryDeclaration = "export const dir = dirname(fileURLToPath(import.meta.url));";

if (!adapterSource.includes(directoryDeclaration))
  throw new Error("adapter-node layout changed; review the desktop asset path override");

writeFileSync(
  adapterConfig,
  adapterSource.replace(directoryDeclaration, 'export const dir = process.env["CANOPY_WEB_ASSETS_DIR"];'),
);

const webNotices = await buildSidecar("web", join(runtime, "web/handler.js"));
const catalog = readNotices(readFileSync(join(runtime, "web/client", licenseAsset), "utf8"));

writeFileSync(join(runtime, "THIRD_PARTY_NOTICES.txt"), noticesText(mergeNotices(catalog, webNotices)));

copyFileSync(join(desktop, "THIRD_PARTY_NOTICES.md"), join(runtime, "THIRD_PARTY_NOTICES.md"));

cpSync(join(desktop, "licenses"), join(runtime, "licenses"), { recursive: true });

copyFileSync(join(root, "packages/ui/THIRD_PARTY_NOTICES.md"), join(runtime, "licenses/Tabler-LICENSE.md"));

copyFileSync(join(pgPackage, "LICENSE.md"), join(runtime, "licenses/postgres-distribution-LICENSE.md"));

if (process.platform === "darwin") thinMachOFiles(runtime, process.arch);

// The same build choice drives the compiled gateway and the controller bootstrap contract.
writeFileSync(
  join(runtime, "target.json"),
  JSON.stringify({
    target,
    bun: Bun.version,
    postgres: pgVersion,
    databaseBootstrap: sqliteRuntimeReady ? "sqlite-v1" : "postgres",
  }),
);

console.info(`Canopy desktop runtime ready: ${target}`);
