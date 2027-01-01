import { dlopen, ptr } from "bun:ffi";
import { Buffer } from "node:buffer";
import { constants, openSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { SkillDirectory } from "../agent-environment/skill-directory.ts";
import { directoryCString } from "./directory-handle-unix.ts";

const mac = process.platform === "darwin";
const pathPair = { args: ["i32", "cstring", "i32", "cstring"], returns: "i32" } as const;

function syscalls() {
  return dlopen(mac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    renameat: pathPair,
    unlinkat: { args: ["i32", "cstring", "i32"], returns: "i32" },
  });
}

let native: ReturnType<typeof syscalls> | undefined;

function openAtLibrary() {
  return dlopen(mac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    // The variadic mode is on the stack after x0 through x7 on Darwin arm64.
    openat: {
      args: ["i32", "cstring", "i32", "i32", "i32", "i32", "i32", "i32", "i32"],
      returns: "i32",
    },
  });
}

let openAt: ReturnType<typeof openAtLibrary> | undefined;

function exclusiveRename() {
  const signature = { args: ["i32", "cstring", "i32", "cstring", "u32"], returns: "i32" } as const;

  if (mac) return dlopen("/usr/lib/libSystem.B.dylib", { renameatx_np: signature }).symbols.renameatx_np;

  return dlopen("libc.so.6", { renameat2: signature }).symbols.renameat2;
}

let renameExclusive: ReturnType<typeof exclusiveRename> | undefined;

function windowsFilesystem() {
  return dlopen("kernel32.dll", { MoveFileExW: { args: ["ptr", "ptr", "u32"], returns: "i32" } });
}

let windows: ReturnType<typeof windowsFilesystem> | undefined;

const wide = (path: string) => Buffer.from(`${path}\0`, "utf16le");

/** The caller keeps this directory pinned until publication and closes the staging descriptor first. */
export function stageFile(
  directory: SkillDirectory,
  temp: string,
  name: string,
  replace: boolean,
  failure: () => Error,
) {
  const mode = 0o600;
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  const parent = directory.fd;

  if (parent === undefined) {
    const staging = join(directory.path, temp);
    const destination = join(directory.path, name);

    return {
      fd: openSync(staging, flags, mode),
      publish() {
        const { MoveFileExW } = (windows ??= windowsFilesystem()).symbols;

        if (!MoveFileExW(ptr(wide(staging)), ptr(wide(destination)), replace ? 1 : 0)) throw failure();
      },
      discard: () => unlinkSync(staging),
    };
  }

  const { symbols } = (native ??= syscalls());
  const source = directoryCString(temp);
  const destination = directoryCString(name);
  const create = (openAt ??= openAtLibrary()).symbols.openat;

  const file =
    mac && process.arch === "arm64"
      ? create(parent, source, flags, 0, 0, 0, 0, 0, mode)
      : create(parent, source, flags, mode, 0, 0, 0, 0, 0);

  if (file < 0) throw failure();

  return {
    fd: file,
    publish() {
      const result = replace
        ? symbols.renameat(parent, source, parent, destination)
        : (renameExclusive ??= exclusiveRename())(parent, source, parent, destination, mac ? 4 : 1);

      if (result !== 0) throw failure();
    },
    discard() {
      symbols.unlinkat(parent, source, 0);
    },
  };
}
