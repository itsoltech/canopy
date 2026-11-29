import { existsSync } from "node:fs";
import { z } from "zod";
import { safeAcpPath } from "../cli-tools/acp-executable.ts";
import type { RegistryHost } from "./manifest.ts";

const architectures = new Map([
  ["x64", "x86_64"],
  ["arm64", "aarch64"],
]);

function binaryTarget() {
  const arch = architectures.get(process.arch);

  if (!arch) return undefined;

  if (process.platform === "win32") return `windows-${arch}`;

  if (process.platform === "darwin") return `darwin-${arch}`;

  if (process.platform !== "linux") return undefined;

  const report = z
    .object({ header: z.object({ glibcVersionRuntime: z.string().optional() }) })
    .safeParse(process.report?.getReport());

  if (report.success && report.data.header.glibcVersionRuntime) return `linux-${arch}`;

  if (existsSync(`/lib/ld-musl-${arch}.so.1`)) return `linux-${arch}-musl`;

  return undefined;
}

let target: string | null | undefined;

export function registryHost(): RegistryHost {
  if (target === undefined) target = binaryTarget() ?? null;
  const windows = process.platform === "win32";
  const path = safeAcpPath(process.env["PATH"] ?? process.env["Path"]);
  const which = (name: string) => Bun.which(name, { PATH: path });

  return {
    target: target ?? undefined,
    npm: which("node") && which(windows ? "npm.cmd" : "npm"),
    uv: which("uv"),
    bzip2: which(windows ? "bzip2.exe" : "bzip2"),
    python: which(windows ? "python" : "python3"),
  };
}
