import { dlopen, ptr } from "bun:ffi";
import { readdirSync } from "node:fs";
import { win32 } from "node:path";

export const READ_CONTROL = 0x00020000;
export const DELETE = 0x00010000;
export const FILE_READ_ATTRIBUTES = 0x80;
export const FILE_LIST_DIRECTORY = 1;
export const GENERIC_READ = 0x80000000;
export const GENERIC_WRITE = 0x40000000;
export const DIRECTORY = 0x10;
export const REPARSE_POINT = 0x400;

const NO_FOLLOW = 0x02200000; // OPEN_REPARSE_POINT | BACKUP_SEMANTICS
const SHARE_READ_WRITE = 3; // Excludes FILE_SHARE_DELETE so the checked name cannot be moved.
const INVALID_HANDLE = 0xffffffffffffffffn;

const native = () =>
  dlopen("kernel32.dll", {
    CloseHandle: { args: ["u64"], returns: "i32" },
    CreateDirectoryW: { args: ["ptr", "ptr"], returns: "i32" },
    CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "u64"], returns: "u64" },
    GetCurrentProcess: { args: [], returns: "u64" },
    GetDriveTypeW: { args: ["ptr"], returns: "u32" },
    GetFileInformationByHandleEx: { args: ["u64", "i32", "ptr", "u32"], returns: "i32" },
    GetFileType: { args: ["u64"], returns: "u32" },
    GetFinalPathNameByHandleW: { args: ["u64", "ptr", "u32", "u32"], returns: "u32" },
    GetVolumeInformationByHandleW: {
      args: ["u64", "ptr", "u32", "ptr", "ptr", "ptr", "ptr", "u32"],
      returns: "i32",
    },
    LocalFree: { args: ["u64"], returns: "u64" },
    ReadFile: { args: ["u64", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
    SetFileInformationByHandle: { args: ["u64", "i32", "ptr", "u32"], returns: "i32" },
    WriteFile: { args: ["u64", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
  });

let library: ReturnType<typeof native> | undefined;
export const kernel = () => (library ??= native()).symbols;

export function unsafeStorage(): Error {
  return new Error("Windows could not verify private secret storage.");
}

export function extendedPath(path: string): string {
  return `\\\\?\\${path}`;
}

export function wide(path: string): Buffer {
  return Buffer.from(`${path}\0`, "utf16le");
}

export function openExisting(path: string, access: number): bigint {
  const name = wide(extendedPath(path));
  const handle = kernel().CreateFileW(ptr(name), access, SHARE_READ_WRITE, null, 3, NO_FOLLOW, 0n);

  if (handle === INVALID_HANDLE) throw unsafeStorage();

  return handle;
}

export function createFile(path: string, attributes: Uint8Array): bigint {
  const name = wide(extendedPath(path));
  const access = GENERIC_WRITE | DELETE | READ_CONTROL | FILE_READ_ATTRIBUTES;
  const handle = kernel().CreateFileW(ptr(name), access, 0, ptr(attributes), 1, NO_FOLLOW, 0n);

  if (handle === INVALID_HANDLE) throw unsafeStorage();

  return handle;
}

export function checkedAttributes(handle: bigint, path: string): number {
  const finalName = Buffer.alloc(65536);
  const length = kernel().GetFinalPathNameByHandleW(handle, ptr(finalName), finalName.length / 2, 0);

  if (
    !length ||
    length >= finalName.length / 2 ||
    finalName.toString("utf16le", 0, length * 2) !== extendedPath(path) ||
    kernel().GetFileType(handle) !== 1 // FILE_TYPE_DISK
  )
    throw unsafeStorage();

  // FileAttributeTagInfo reports reparse points opened with OPEN_REPARSE_POINT.
  const info = information(handle, 9, 8);

  return info.readUInt32LE(0);
}

export function requireDirectory(handle: bigint, path: string): void {
  if ((checkedAttributes(handle, path) & (DIRECTORY | REPARSE_POINT)) !== DIRECTORY) throw unsafeStorage();
}

export function requireLocalAcls(handle: bigint, drive: string): void {
  const name = wide(drive);
  const driveType = kernel().GetDriveTypeW(ptr(name));
  const flags = Buffer.alloc(4);

  if (
    (driveType !== 3 && driveType !== 2 && driveType !== 6) || // Fixed, removable or RAM disk.
    !kernel().GetVolumeInformationByHandleW(handle, null, 0, null, null, ptr(flags), null, 0) ||
    !(flags.readUInt32LE(0) & 8) // FILE_PERSISTENT_ACLS
  )
    throw unsafeStorage();
}

function information(handle: bigint, kind: number, size: number): Buffer {
  const buffer = Buffer.alloc(size);

  if (!kernel().GetFileInformationByHandleEx(handle, kind, ptr(buffer), size)) throw unsafeStorage();

  return buffer;
}

export function regularFileSize(handle: bigint, path: string): bigint {
  if (checkedAttributes(handle, path) & (DIRECTORY | REPARSE_POINT)) throw unsafeStorage();

  const info = information(handle, 1, 24); // FileStandardInfo

  if (info.readUInt32LE(16) !== 1 || info[20]) throw unsafeStorage(); // NumberOfLinks, DeletePending

  return info.readBigInt64LE(8); // EndOfFile
}

export function renameHandle(handle: bigint, destination: string): void {
  const name = wide(extendedPath(destination));
  // FILE_RENAME_INFO on supported 64-bit Windows. FileName starts at offset 20.
  const info = Buffer.alloc(20 + name.length);
  info.writeUInt32LE(1, 0); // ReplaceIfExists
  info.writeUInt32LE(name.length - 2, 16);
  name.copy(info, 20);

  if (!kernel().SetFileInformationByHandle(handle, 3, ptr(info), info.length)) throw unsafeStorage();
}

export function deleteHandle(handle: bigint): void {
  const info = Buffer.from([1]); // FILE_DISPOSITION_INFO.DeleteFile

  if (!kernel().SetFileInformationByHandle(handle, 4, ptr(info), info.length)) throw unsafeStorage();
}

export function purgeDirectoryContents(path: string, nestedDirectories: number): void {
  // The caller has this directory pinned. Children are opened without following reparse points.
  for (const name of readdirSync(extendedPath(path))) {
    const child = win32.join(path, name);
    const handle = openExisting(child, DELETE | FILE_READ_ATTRIBUTES);

    try {
      if ((checkedAttributes(handle, child) & (DIRECTORY | REPARSE_POINT)) === DIRECTORY) {
        if (!nestedDirectories) throw unsafeStorage();
        purgeDirectoryContents(child, nestedDirectories - 1);
      }

      deleteHandle(handle);
    } finally {
      kernel().CloseHandle(handle);
    }
  }
}
