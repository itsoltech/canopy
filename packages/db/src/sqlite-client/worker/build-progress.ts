import { runProcess } from "@canopy/process-governor";
import { dirname, join } from "node:path";

// SQLite supplies its own ABI table, including on macOS with the custom dylib.
export async function buildProgress(
  directory: string,
  target = `${process.platform}-${process.arch}`,
  signal?: AbortSignal,
) {
  const [os, arch] = target.split("-");
  const cpu = arch === "arm64" ? "aarch64" : "x86_64";
  const windows = os === "windows" || os === "win32";
  const suffix = windows ? "dll" : os === "darwin" ? "dylib" : "so";
  const output = join(directory, "read-progress." + suffix);
  const triple = windows ? cpu + "-pc-windows-msvc" : os === "darwin" ? cpu + "-apple-macos13" : cpu + "-linux-gnu";

  const compiler =
    os === "darwin" && process.platform !== "darwin"
      ? ["zig", "cc", "-target", cpu + "-macos.13.0"]
      : ["clang", "--target=" + triple, ...(os === "darwin" ? [] : ["-fuse-ld=lld"])];

  signal?.throwIfAborted();

  const build = await runProcess(
    {
      argv: [
        ...compiler,
        "-std=c11",
        // SQLite supplies the ABI. Use Clang's freestanding C headers even when the host has libc headers.
        "-ffreestanding",
        "-O2",
        ...(windows ? [] : ["-fPIC"]),
        ...(os === "darwin" ? ["-dynamiclib"] : ["-nostdlib", "-shared"]),
        ...(windows ? ["-Wl,/noentry"] : []),
        ...(os === "darwin" ? ["-Wl,-install_name,@rpath/read-progress.dylib"] : []),
        "-I",
        dirname(require.resolve("sqlite-source/package.json")),
        join(import.meta.dir, "progress.c"),
        "-o",
        output,
      ],

      cwd: directory,
      env: { ...process.env, TMPDIR: directory, TEMP: directory, TMP: directory },
      timeoutMs: 60_000,
      ...(signal && { signal }),
    },
    { kind: "utility", ...(signal && { signal }) },
  );

  if (build.code !== 0) throw new Error("Building SQLite read progress handler failed: " + build.stderr);

  return output;
}
