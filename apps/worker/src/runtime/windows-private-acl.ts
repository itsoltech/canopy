import { lstatSync } from "node:fs";
import { join } from "node:path";

const WINDOWS_SID = /^S-1-\d+(?:-\d+)+$/;
let cachedUserSid: string | undefined;

function system32Binary(name: string): string {
  const root = process.env["SystemRoot"] || process.env["SYSTEMROOT"] || "C:\\Windows";

  return join(root, "System32", name);
}

function currentWindowsUserSid(): string {
  if (cachedUserSid) return cachedUserSid;

  const result = Bun.spawnSync([system32Binary("whoami.exe"), "/user", "/fo", "csv", "/nh"], {
    stdout: "pipe",
    stderr: "ignore",
  });

  if (result.exitCode !== 0) throw new Error("could not determine current Windows user SID");
  const match = /"(S-1-\d+(?:-\d+)+)"/.exec(result.stdout.toString("utf8"));

  if (!match?.[1] || !WINDOWS_SID.test(match[1])) throw new Error("unexpected Windows user SID format");
  cachedUserSid = match[1];

  return cachedUserSid;
}

function verifyExactPrivateAcl(dir: string): void {
  const inspect = Bun.spawnSync([system32Binary("icacls.exe"), dir], { stdout: "pipe", stderr: "ignore" });

  if (inspect.exitCode !== 0) throw new Error("could not inspect thread secrets directory ACL");

  const aceLines = inspect.stdout
    .toString("utf8")
    .split(/\r?\n/)
    .map((line, index) => (index === 0 ? line.slice(dir.length).trim() : line.trim()))
    .filter((line) => /\([^)]+\)/.test(line));

  const valid =
    aceLines.length === 2 &&
    aceLines.every((line) => !line.includes("(I)") && /:\(OI\)\(CI\)\(F\)$/i.test(line)) &&
    aceLines.some((line) => /\\SYSTEM:\(OI\)\(CI\)\(F\)$/i.test(line));

  if (!valid) throw new Error("unsafe thread secrets directory ACL");
}

/**
 * Restricts a directory's NTFS ACL to the current user and LocalSystem, removing inherited permissions,
 * and verifies that no unrelated explicit principal grants remain.
 */
export function restrictWindowsDirectoryAcl(dir: string): void {
  if (process.platform !== "win32") return;
  const stat = lstatSync(dir);

  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("unsafe thread secrets directory");
  const sid = currentWindowsUserSid();

  const result = Bun.spawnSync(
    [system32Binary("icacls.exe"), dir, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"],
    { stdout: "ignore", stderr: "ignore" },
  );

  if (result.exitCode !== 0) throw new Error("could not restrict thread secrets directory ACL");
  verifyExactPrivateAcl(dir);
}
