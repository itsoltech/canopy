import { createHash } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readSourceText } from "../import/read.ts";
import type { DesktopPointerStyle } from "./desktop-pointer-types.ts";

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const travel = z.number().int().min(30).max(700);

const style = z
  .object({
    accent: color,
    fill: color,
    rim: color,
    size: z.number().min(0.5).max(4),
    travelMinMs: travel,
    travelMaxMs: travel,
    ripple: z.boolean(),
  })
  .refine((value) => value.travelMinMs <= value.travelMaxMs);

const preference = z.object({ session: z.string(), style: style.nullable() });

function fileName(session: string): string {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(session)) throw new Error("Invalid desktop pointer session");

  // Preserve distinct session keys on case-insensitive volumes, including Windows reserved names.
  return `${createHash("sha256").update(session).digest("hex")}.json`;
}

function syncDirectory(path: string): void {
  if (process.platform === "win32") return;
  const fd = openSync(path, "r");

  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function preferenceDirectory(root: string, create: boolean): string {
  const directory = join(root, "desktop-pointers");

  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory, { throwIfNoEntry: false });

  if (stat && (!stat.isDirectory() || stat.isSymbolicLink()))
    throw new Error("Invalid desktop pointer preference directory");

  return directory;
}

/** Separate files keep concurrent thread updates independent. */
export class DesktopPointerPreferences {
  constructor(private readonly dataDir: string) {}

  /** Only a missing preference uses the default. Explicit opt-outs and unreadable records suppress the cursor. */
  get(session: string): DesktopPointerStyle | null | undefined {
    try {
      const name = fileName(session);
      const root = realpathSync(this.dataDir);
      const directory = preferenceDirectory(root, false);
      const path = join(directory, name);

      if (!lstatSync(path, { throwIfNoEntry: false })) return undefined;

      const json = readSourceText({ root, path }, 1024);

      if (!json) return null;
      const saved = preference.parse(JSON.parse(json));

      return saved.session === session ? saved.style : null;
    } catch {
      return null;
    }
  }

  set(session: string, value: DesktopPointerStyle | null): void {
    const name = fileName(session);
    const setting = preference.shape.style.parse(value);
    const directory = preferenceDirectory(this.dataDir, true);
    const path = join(directory, name);
    const temporary = join(directory, `.${crypto.randomUUID()}.tmp`);
    const fd = openSync(temporary, "wx", 0o600);

    try {
      try {
        writeFileSync(fd, JSON.stringify({ session, style: setting }));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }

      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }

    syncDirectory(directory);
  }

  clear(session: string): void {
    const name = fileName(session);
    const directory = preferenceDirectory(this.dataDir, false);
    const path = join(directory, name);

    if (!lstatSync(path, { throwIfNoEntry: false })) return;

    rmSync(path, { force: true });
    syncDirectory(directory);
  }
}
