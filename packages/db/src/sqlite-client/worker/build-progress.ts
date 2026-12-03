import { dirname, join } from "node:path";

// A freestanding extension. SQLite supplies its own ABI table, including on macOS
// with the custom dylib. Neither a system SQLite nor target libc is linked.
export async function buildProgress(directory: string, target = `${process.platform}-${process.arch}`) {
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

  const build = Bun.spawn(
    [
      ...compiler,
      "-std=c11",
      "-O2",
      ...(windows ? [] : ["-fPIC"]),
      "-nostdlib",
      "-shared",
      ...(windows ? ["-Wl,/noentry"] : []),
      ...(os === "darwin" ? ["-Wl,-install_name,@rpath/read-progress.dylib"] : []),
      "-I",
      dirname(require.resolve("sqlite-source/package.json")),
      join(import.meta.dir, "progress.c"),
      "-o",
      output,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );

  const [code, errors] = await Promise.all([build.exited, new Response(build.stderr).text()]);

  if (code !== 0) throw new Error("Building SQLite read progress handler failed: " + errors);

  return output;
}
