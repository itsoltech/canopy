import { lstatSync, readFileSync, rmSync } from "node:fs";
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

  if (result.exitCode !== 0) throw new Error(`could not determine current Windows user SID (exit ${result.exitCode})`);
  const match = /"(S-1-\d+(?:-\d+)+)"/.exec(result.stdout.toString("utf8"));

  if (!match?.[1] || !WINDOWS_SID.test(match[1])) throw new Error("unexpected Windows user SID format");
  cachedUserSid = match[1];

  return cachedUserSid;
}

function verifyExactPrivateSddl(dir: string, userSid: string): void {
  const aclFile = `${dir}.${crypto.randomUUID()}.acl`;

  try {
    const save = Bun.spawnSync([system32Binary("icacls.exe"), dir, "/save", aclFile], {
      stdout: "ignore",
      stderr: "ignore",
    });

    if (save.exitCode !== 0) throw new Error(`could not inspect thread secrets directory ACL (exit ${save.exitCode})`);
    const raw = readFileSync(aclFile, "utf16le").replace(/^\uFEFF/, "");
    const lines = raw.split(/\r?\n/).filter((line) => line.length > 0);
    const sddl = lines[1] ?? "";
    const daclPart = sddl.split("S:")[0] ?? "";
    const daclMatch = /^D:([A-Z]*)(\(.*\))$/.exec(daclPart);

    if (!daclMatch?.[1]?.includes("P")) throw new Error("unsafe thread secrets directory ACL (unprotected DACL)");
    const aces = [...daclMatch[2]!.matchAll(/\(([^()]+)\)/g)].map((match) => match[1]!);

    const allowedTrustees = new Set(["SY", "S-1-5-18", userSid, ...(userSid.endsWith("-500") ? ["LA"] : [])]);
    let hasUserGrant = false;

    for (const ace of aces) {
      const parts = ace.split(";");

      if (parts.length !== 6) throw new Error("unsafe thread secrets directory ACL (malformed ACE)");
      const [type, flags, rights, , , trustee] = parts;

      if (type !== "A" || !flags || flags.includes("ID") || !rights || !trustee)
        throw new Error(`unsafe thread secrets directory ACL (ace ${type ?? "?"}:${flags ?? "?"})`);

      if (!allowedTrustees.has(trustee)) {
        const kind = trustee.startsWith("S-1-") ? "foreign-sid" : trustee;

        throw new Error(`unsafe thread secrets directory ACL (trustee ${kind})`);
      }

      if (trustee === userSid || (userSid.endsWith("-500") && trustee === "LA") || userSid === "S-1-5-18")
        hasUserGrant = true;
    }

    if (aces.length === 0 || !hasUserGrant) throw new Error("unsafe thread secrets directory ACL (missing owner ACE)");
  } finally {
    rmSync(aclFile, { force: true });
  }
}

/**
 * Restricts a directory's NTFS ACL to the current user and LocalSystem, removing inherited permissions,
 * and verifies via SDDL that no inherited or unrelated principal grants remain.
 */
export function restrictWindowsDirectoryAcl(dir: string): void {
  if (process.platform !== "win32") return;
  const stat = lstatSync(dir);

  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("unsafe thread secrets directory");
  const sid = currentWindowsUserSid();

  const result = Bun.spawnSync(
    [
      system32Binary("icacls.exe"),
      dir,
      "/inheritance:r",
      "/remove:g",
      "*S-1-5-32-544",
      "/grant:r",
      `*${sid}:(OI)(CI)F`,
      "/grant:r",
      "*S-1-5-18:(OI)(CI)F",
    ],
    { stdout: "ignore", stderr: "ignore" },
  );

  if (result.exitCode !== 0)
    throw new Error(`could not restrict thread secrets directory ACL (exit ${result.exitCode})`);
  verifyExactPrivateSddl(dir, sid);
}
