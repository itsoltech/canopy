import { isUtf8 } from "node:buffer";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  type BigIntStats,
} from "node:fs";
import { join, parse, resolve } from "node:path";
import { copyGenerated, copySafePath, copySecret } from "@canopy/domain/workspace-copy";
import { directoryCString, unixDirectorySymbols } from "../files/directory-handle-unix.ts";
import { openWindowsDiffFile } from "../files/diff-source-windows.ts";
import { exactLocation } from "../files/file-mutation.ts";
import { descriptorPath } from "../images/descriptor-path.ts";

export const unavailable = () => new Error("Workspace inspection unavailable.");
const MAX_FILE_BYTES = 192 * 1024;

const source =
  /\.(?:[cm]?[jt]sx?|svelte|vue|astro|css|scss|less|html?|jsonc?|ya?ml|toml|xml|mdx?|txt|rst|graphql|gql|sql|proto|sh|bash|zsh|fish|ps1|pyi?|rb|php|pl|r|go|rs|java|kts?|scala|groovy|swift|dart|cs|fsx?|vb|c|cc|cpp|cxx|h|hh|hpp|m|mm|zig|lua|exs?|erl|hrl|hs|ml|mli|clj[cs]?|tf|cmake|gradle|properties)$/iu;

export function inspectionLocation(path: string) {
  const parts = path.split("/");

  return (
    path.length <= 1024 &&
    parts.length <= 32 &&
    copySafePath(path) &&
    !copySecret(path) &&
    !copyGenerated(path) &&
    !parts.some((part) => part.startsWith(".") || /^(?:thread-secrets|auth\.json|tokens?\.json)$/iu.test(part))
  );
}

export function inspectionPath(path: string) {
  const name = path.split("/").at(-1) ?? "";

  return (
    inspectionLocation(path) &&
    (source.test(name) || /^(?:Dockerfile|Makefile|Rakefile|Gemfile|Jenkinsfile|CMakeLists\.txt)$/u.test(name))
  );
}

const identity = (stat: BigIntStats) => `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;

export function inspectionRoot(cwd: string) {
  if (
    !cwd ||
    !exactLocation(resolve(cwd), cwd) ||
    !exactLocation(realpathSync.native(cwd), cwd) ||
    parse(cwd).root === cwd
  )
    throw unavailable();
  const stat = lstatSync(cwd, { bigint: true });

  if (!stat.isDirectory() || cwd.split(/[\\/]/u).some((part) => /^(?:\.git|thread-secrets)$/iu.test(part)))
    throw unavailable();

  return identity(stat);
}

// st_dev alone cannot detect a same-device Linux bind mount. Read the mount ID of the actual open object.
function mount(fd: number) {
  if (process.platform !== "linux") return String(fstatSync(fd, { bigint: true }).dev);
  const id = /^mnt_id:\s*(\d+)$/mu.exec(readFileSync(`/proc/self/fdinfo/${fd}`, "ascii"))?.[1];

  if (!id) throw unavailable();

  return id;
}

function regular(stat: BigIntStats) {
  if (!stat.isFile() || stat.nlink !== 1n || stat.size > BigInt(MAX_FILE_BYTES) || !(stat.mode & 0o444n))
    throw unavailable();

  return `${identity(stat)}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function unixSource(root: string, rootId: string, path: string) {
  const darwin = process.platform === "darwin";

  if ((!darwin && process.platform !== "linux") || !["x64", "arm64"].includes(process.arch)) throw unavailable();
  const noFollow = constants.O_NOFOLLOW | (darwin ? 0x1000000 : 0x80000); // O_CLOEXEC
  const directory = constants.O_DIRECTORY | constants.O_RDONLY | noFollow;
  const { openat } = unixDirectorySymbols();
  const ancestors = root.split("/").filter(Boolean);
  const parts = [...ancestors, ...path.split("/")];
  let fd = openSync("/", directory);
  let volume = "";

  try {
    for (const [index, part] of parts.entries()) {
      if (index === ancestors.length) {
        if (identity(fstatSync(fd, { bigint: true })) !== rootId) throw unavailable();
        volume = mount(fd);
      }

      const leaf = index === parts.length - 1;
      // O_PATH pins even a substituted device without opening its driver. Reopen regular files by fd below.
      const leafFlags = noFollow | (darwin ? constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOCTTY : 0x200000);
      const next = openat(fd, directoryCString(part), leaf ? leafFlags : directory);

      if (next < 0) throw unavailable();
      closeSync(fd);
      fd = next;

      if (volume && mount(fd) !== volume) throw unavailable();
    }

    regular(fstatSync(fd, { bigint: true }));

    if (!darwin) {
      const readable = openSync(`/proc/self/fd/${fd}`, constants.O_RDONLY | constants.O_NONBLOCK);
      closeSync(fd);
      fd = readable;
    }

    const owned = fd;
    fd = -1;

    return { fd: owned, close: () => closeSync(owned) };
  } finally {
    if (fd >= 0) closeSync(fd);
  }
}

/** Validate every listed name exactly like a read. No unchecked Git names or OS errors leave the worker. */
function withSource<T>(
  root: string,
  rootId: string,
  path: string,
  consume: (fd: number, size: number, revision: string) => T,
) {
  if (!inspectionPath(path)) throw unavailable();
  // Git can still list an indexed file under a directory that has since become its own checkout.
  let parent = root;

  for (const component of path.split("/").slice(0, -1)) {
    parent = join(parent, component);

    if (lstatSync(join(parent, ".git"), { throwIfNoEntry: false })) throw unavailable();
  }

  const absolute = join(root, path);
  const first = regular(lstatSync(absolute, { bigint: true }));
  const windows = process.platform === "win32";
  const opened = windows ? openWindowsDiffFile(root, path) : unixSource(root, rootId, path);

  try {
    const verify = () => {
      const location = windows ? realpathSync.native(absolute) : descriptorPath(opened.fd);
      const stat = fstatSync(opened.fd, { bigint: true });

      if (
        !exactLocation(location, absolute) ||
        regular(stat) !== first ||
        inspectionRoot(root) !== rootId ||
        regular(lstatSync(absolute, { bigint: true })) !== first
      )
        throw unavailable();

      return Number(stat.size);
    };

    const size = verify();
    const result = consume(opened.fd, size, first);
    verify();

    return result;
  } finally {
    opened.close();
  }
}

export function inspectFile(root: string, rootId: string, path: string, budget: { remaining: number }) {
  return withSource(root, rootId, path, (fd, size, revision) => {
    if (size + 1 > budget.remaining) throw unavailable();
    budget.remaining -= size + 1;
    const buffer = Buffer.alloc(size + 1);

    // One extra byte detects growth and pseudo-files whose st_size does not describe their contents.
    if (readSync(fd, buffer, 0, buffer.length, 0) !== size) throw unavailable();
    const bytes = buffer.subarray(0, size);

    if (bytes.includes(0) || !isUtf8(bytes)) throw unavailable();

    return { text: bytes.toString("utf8"), revision };
  });
}

/** Git and native read authority are asynchronous. Reopen through the same boundary before releasing any bytes. */
export function stillInspectable(root: string, rootId: string, path: string, expected: string) {
  try {
    return withSource(root, rootId, path, (_fd, _size, revision) => revision === expected);
  } catch {
    return false;
  }
}
