import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ThreadSecretDeliverySchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { projectSecretGuard } from "./project-secret-guard.ts";
import { ThreadSecretFiles } from "./thread-secrets.ts";
import { GENERIC_READ, kernel, openExisting } from "./windows-thread-secret-native.ts";

const temp = tempDirs();
const windows = test.skipIf(process.platform !== "win32");
const syntheticValue = "synthetic-Żółć";

function fileDelivery(cwd: string, threadId = crypto.randomUUID(), turnId = "") {
  return create(ThreadSecretDeliverySchema, {
    threadId,
    turnId,
    requestId: crypto.randomUUID(),
    revision: 1,
    cwd,
    value: syntheticValue,
    expiresAt: timestampFromDate(new Date(Date.now() + 120_000)),
  });
}

function powershell(path: string, script: string): void {
  const systemRoot = process.env["SystemRoot"] || "C:\\Windows";
  const executable = join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const encoded = Buffer.from(`$ErrorActionPreference = 'Stop'\n${script}`, "utf16le").toString("base64");

  const result = Bun.spawnSync([executable, "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
    env: { ...process.env, CANOPY_TEST_SECRET_PATH: path },
    stdout: "pipe",
    stderr: "pipe",
  });

  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

function expectPrivateAcl(path: string): void {
  // Read back through .NET independently of the worker FFI bindings.
  powershell(
    path,
    `
    $path = $env:CANOPY_TEST_SECRET_PATH
    $readDacl = [System.Security.AccessControl.AccessControlSections]::Access
    $sections = $readDacl -bor [System.Security.AccessControl.AccessControlSections]::Owner
    $acl = if ([IO.Directory]::Exists($path)) {
      [IO.Directory]::GetAccessControl($path, $sections)
    } else {
      [IO.File]::GetAccessControl($path, $sections)
    }
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $sidType = [System.Security.Principal.SecurityIdentifier]
    $rules = @($acl.GetAccessRules($true, $true, $sidType))
    $expected = @{ 'S-1-5-18' = $true }
    $expected[$user] = $true
    if (!$acl.AreAccessRulesProtected -or $acl.GetOwner($sidType).Value -ne $user) {
      throw 'Expected a protected DACL and the process user as owner'
    }
    if ($rules.Count -ne $expected.Count) {
      throw 'Unexpected DACL principals'
    }
    foreach ($rule in $rules) {
      $principal = $rule.IdentityReference.Value
      if (!$expected.ContainsKey($principal)) { throw 'Unexpected DACL principal' }
      $expected.Remove($principal)
      if ($rule.IsInherited -or $rule.AccessControlType -ne 'Allow' -or
          $rule.FileSystemRights -ne 'FullControl') {
        throw 'Expected explicit full control for each allowed principal'
      }
    }
  `,
  );
}

windows(
  "publishes a protected secret atomically and purges the legacy directory and revoked files",
  () => {
    const data = temp("canopy-sekret-Ż-");
    const workspace = temp("canopy-secret-workspace-");
    const alias = join(temp("canopy-secret-alias-"), "worker");
    symlinkSync(data, alias, "junction");
    const stale = join(data, "thread-secrets", crypto.randomUUID());
    mkdirSync(stale, { recursive: true });
    const abandoned = join(stale, `${crypto.randomUUID()}.${crypto.randomUUID()}.partial`);
    writeFileSync(abandoned, syntheticValue);
    const files = new ThreadSecretFiles(alias);
    const delivery = fileDelivery(workspace);

    try {
      expect(existsSync(abandoned)).toBe(false);
      const first = files.apply(delivery);
      expect(first.applied).toBe(true);
      expect(first.file).not.toContain(alias);
      expect(readFileSync(first.file, "utf8") === syntheticValue).toBe(true);

      const replacement = `${syntheticValue}-replacement`;
      const locked = openExisting(first.file, GENERIC_READ);

      try {
        expect(files.apply({ ...delivery, revision: 2, value: replacement }).applied).toBe(false);
        expect(readFileSync(first.file, "utf8") === syntheticValue).toBe(true);
        expect(readdirSync(dirname(first.file))).toEqual([delivery.requestId]);
      } finally {
        kernel().CloseHandle(locked);
      }

      const second = files.apply({ ...delivery, revision: 2, value: replacement });
      expect(second.applied).toBe(true);
      expect(second.file).toBe(first.file);
      expect(readdirSync(dirname(second.file))).toEqual([delivery.requestId]);
      expect(files.readManualSecret(delivery.threadId, delivery.requestId) === replacement).toBe(true);

      expectPrivateAcl(files.root);
      expectPrivateAcl(dirname(second.file));
      expectPrivateAcl(second.file);
      expect(files.apply({ ...delivery, revision: 3, remove: true }).applied).toBe(true);
      expect(existsSync(second.file)).toBe(false);
    } finally {
      files.close();
    }
  },
  30_000,
);

windows(
  "rejects a project file if the thread directory has an extra access rule",
  () => {
    const data = temp("canopy-secret-acl-");
    const files = new ThreadSecretFiles(join(dirname(data), basename(data).toUpperCase()));
    const delivery = fileDelivery(temp("canopy-secret-workspace-"), crypto.randomUUID(), crypto.randomUUID());

    try {
      projectSecretGuard(delivery.threadId).ready();
      files.beginProjectTurn(delivery.threadId, delivery.turnId);
      const dir = files.threadDir(delivery.threadId);
      powershell(
        dir,
        `
      $path = $env:CANOPY_TEST_SECRET_PATH
      $acl = [IO.Directory]::GetAccessControl($path, [System.Security.AccessControl.AccessControlSections]::Access)
      $everyone = [System.Security.Principal.SecurityIdentifier]::new('S-1-1-0')
      $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($everyone, 'ReadAndExecute', 'Allow')
      $acl.AddAccessRule($rule)
      [IO.Directory]::SetAccessControl($path, $acl)
    `,
      );

      expect(files.threadDir(delivery.threadId)).toBe("");
      expect(files.apply(delivery)).toMatchObject({ applied: false, rejected: true, file: "" });
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      files.close();
    }
  },
  30_000,
);

windows("keeps memory leases working when an unsafe secret root prevents initialization", () => {
  const data = temp("canopy-secret-disabled-");
  const outside = temp("canopy-secret-junction-");
  const sentinel = join(outside, "keep");
  writeFileSync(sentinel, syntheticValue);
  symlinkSync(outside, join(data, "thread-secrets"), "junction");
  const files = new ThreadSecretFiles(data);
  const delivery = fileDelivery(temp("canopy-secret-workspace-"), crypto.randomUUID(), crypto.randomUUID());

  try {
    projectSecretGuard(delivery.threadId).ready();
    files.beginProjectTurn(delivery.threadId, delivery.turnId);
    expect(files.threadDir(delivery.threadId)).toBe("");
    expect(files.apply(delivery)).toMatchObject({ applied: false, rejected: true, file: "" });

    const lease = {
      ...delivery,
      memoryOnly: true,
      login: true,
      value: JSON.stringify({
        name: "test",
        username: "test-user",
        password: syntheticValue,
        websites: ["https://example.test/"],
        hide_username: false,
      }),
    };

    expect(files.apply(lease)).toMatchObject({ applied: true, rejected: false, file: "" });
    expect(files.readProjectLogin(lease.threadId, lease.turnId, lease.requestId) === lease.value).toBe(true);
  } finally {
    files.close();
  }

  expect(readdirSync(outside)).toEqual(["keep"]);
});
