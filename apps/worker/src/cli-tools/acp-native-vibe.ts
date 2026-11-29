import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { CliInstallMethod } from "@canopy/contracts";
import { ACP_REGISTRY_INSTALL_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { isAcpUpdate } from "@canopy/domain/acp-agent-versions";
import { runProcess } from "@canopy/process-governor";
import { z } from "zod";
import { packageEnvironment } from "../acp-registry/packages.ts";
import type { NativeAcpTool } from "./acp-native.ts";
import type { CliProbe } from "./discovery.ts";
import { publisherJson, releaseVersion } from "./publisher-metadata.ts";

const pkg = "mistral-vibe";
const metadata = z.object({ info: z.object({ name: z.literal(pkg), version: releaseVersion }) });

// uv preserves an install's constraints and index on upgrade. Only a plain PyPI tool is eligible.
const receipt = z.object({
  tool: z
    .object({
      requirements: z.tuple([z.strictObject({ name: z.literal(pkg) })]),
      entrypoints: z.array(z.object({ name: z.string(), "install-path": z.string() })),
      options: z
        .strictObject({
          index: z.tuple([
            z.strictObject({
              url: z.literal("https://pypi.org/simple"),
              explicit: z.literal(false),
              default: z.literal(true),
              format: z.literal("simple"),
              authenticate: z.literal("auto"),
            }),
          ]),
        })
        .optional(),
    })
    .strict(),
});

async function smallText(file: string) {
  const info = await lstat(file);

  if (!info.isFile() || info.size > 1024 * 1024) throw new Error("Invalid Python installation metadata.");

  return readFile(file, "utf8");
}

async function installation(exe: string, resolved: string, probe: CliProbe) {
  const bin = dirname(resolved);
  const root = dirname(bin);
  const windows = probe.platform === "win32";

  if (basename(bin) !== (windows ? "Scripts" : "bin") || basename(root) !== pkg || (await realpath(exe)) !== resolved)
    return;
  const lib = join(root, windows ? "Lib" : "lib");

  const libraries = windows
    ? [lib]
    : (await readdir(lib)).filter((name) => /^python3\.\d+$/.test(name)).map((dir) => join(lib, dir));

  for (const directory of libraries) {
    const site = join(directory, "site-packages");
    const records = (await readdir(site)).filter((name) => /^mistral_vibe-[\w.]+\.dist-info$/.test(name));

    if (records.length !== 1) continue;
    const dist = join(site, records[0]!);
    const details = await smallText(join(dist, "METADATA"));
    const entry = await smallText(join(dist, "entry_points.txt"));

    if (!/^Name: mistral-vibe\r?$/im.test(details) || !/^vibe-acp\s*=\s*vibe\.acp\.entrypoint:main\s*$/m.test(entry))
      continue;
    const found = releaseVersion.safeParse(/^Version: ([^\s]+)\r?$/m.exec(details)?.[1]);

    if (!found.success) continue;
    const record = await smallText(join(root, "uv-receipt.toml")).catch(() => "");
    const source = receipt.safeParse(Bun.TOML.parse(record));
    const metadata = await smallText(join(dist, "RECORD"));
    const launcher = await lstat(resolved);

    if (!launcher.isFile() || launcher.size > 1024 * 1024) return;

    const digest = createHash("sha256")
      .update(await readFile(resolved))
      .digest("base64url");

    const pathInWheel = relative(site, resolved).split(sep).join("/");
    const owned = metadata.split(/\r?\n/).includes(`${pathInWheel},sha256=${digest},${launcher.size}`);

    if (!owned) return;

    const uv =
      source.success &&
      source.data.tool.entrypoints.some((item) => item.name === basename(exe) && item["install-path"] === exe);

    return { version: found.data, root, uv, record };
  }

  return undefined;
}

export async function nativeVibe(exe: string, resolved: string, probe: CliProbe): Promise<NativeAcpTool | undefined> {
  const inspect = () => installation(exe, resolved, probe).catch(() => undefined);
  const before = await inspect();

  if (!before) return;

  const latest = async (signal: AbortSignal) =>
    (await publisherJson("https://pypi.org/pypi/mistral-vibe/json", metadata, signal, 2 * 1024 ** 2)).info.version;

  const uv = before.uv && probe.which("uv");

  if (!uv)
    return {
      method: before.uv ? CliInstallMethod.UV : CliInstallMethod.OTHER,
      version: before.version,
      latest,
      detail: "Update mistral-vibe in the Python environment containing this executable.",
    };

  return {
    method: CliInstallMethod.UV,
    version: before.version,
    latest,
    resource: `uv:${before.root}`,
    update: async (version, signal, onLines) => {
      const active = await inspect();

      if (
        !active?.uv ||
        !isAcpUpdate("mistral-vibe", before.version, version) ||
        active.record !== before.record ||
        active.version !== before.version
      )
        throw new Error("Check the selected uv installation and target version again.");
      const scratch = await mkdtemp(join(tmpdir(), "canopy-acp-uv-"));

      try {
        onLines(["Updating the selected uv tool installation."]);

        const result = await runProcess(
          {
            argv: [
              uv,
              "tool",
              "upgrade",
              "--no-config",
              "--default-index",
              "https://pypi.org/simple",
              "--no-python-downloads",
              `mistral-vibe==${version}`,
            ],
            cwd: scratch,
            env: { ...packageEnvironment(scratch), UV_TOOL_DIR: dirname(before.root), UV_TOOL_BIN_DIR: dirname(exe) },
            signal,
            timeoutMs: ACP_REGISTRY_INSTALL_TIMEOUT_MS,
            maxBytes: 2 * 1024 * 1024,
          },
          { kind: "install", signal },
        );

        if (result.code !== 0 || (await inspect())?.version !== version)
          throw new Error("uv could not update the selected Mistral Vibe executable.");
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    },
  };
}
